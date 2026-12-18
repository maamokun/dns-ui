import React, { useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import useSWR from 'swr';
import {
  Badge,
  Box,
  Button,
  Flex,
  Grid,
  Heading,
  HStack,
  Input,
  Separator,
  Spinner,
  Table,
  Text,
  VStack,
} from '@chakra-ui/react';
import { Eraser, Search, Server } from 'lucide-react';
import {
  apiFetch,
  ApiError,
  PdnsServerInfo,
  SearchResult,
  StatisticItem,
  Zone,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { orFallback, toastOnError } from '../api/swr';
import { RefreshButton } from '../components/RefreshButton';

export const Route = createFileRoute('/')({
  component: ServerOverview,
});

function ServerOverview() {
  const { selectedServer, selectedServerId } = useAuth();
  const base = selectedServerId ? `/servers/${selectedServerId}` : null;
  const loadError = toastOnError('PowerDNS サーバ情報の取得に失敗しました。', 'load-overview');
  const infoQ = useSWR<PdnsServerInfo>(base && `${base}/info`, loadError);
  const zonesQ = useSWR<Zone[]>(base && `${base}/zones`, loadError);
  const statsQ = useSWR(base && `${base}/stats`, orFallback<StatisticItem[]>([]));
  const info = infoQ.data;
  const zones = zonesQ.data ?? [];
  const stats = statsQ.data ?? [];
  const refreshing = infoQ.isValidating || zonesQ.isValidating || statsQ.isValidating;
  const refreshOverview = () => void Promise.all([infoQ.mutate(), zonesQ.mutate(), statsQ.mutate()]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [flushDomain, setFlushDomain] = useState('');

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedServerId || !searchQuery.trim()) return;
    setSearching(true);
    try {
      const q = searchQuery.includes('*') ? searchQuery.trim() : `*${searchQuery.trim()}*`;
      const res = await apiFetch<SearchResult[]>(
        `/servers/${selectedServerId}/search?q=${encodeURIComponent(q)}&max=50`
      );
      setSearchResults(res);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '検索に失敗しました。');
    } finally {
      setSearching(false);
    }
  };

  const handleFlushCache = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedServerId || !flushDomain.trim()) return;
    try {
      const res = await apiFetch<{ count?: number; result?: string }>(
        `/servers/${selectedServerId}/cache/flush`,
        {
          method: 'PUT',
          body: JSON.stringify({ domain: flushDomain.trim() }),
        }
      );
      toast.success(res.result || `キャッシュをクリアしました (${res.count ?? 0}件)`);
      setFlushDomain('');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'キャッシュクリアに失敗しました。');
    }
  };

  const statValue = (name: string) => {
    const item = stats.find((s) => s.name === name);
    if (!item) return '—';
    return typeof item.value === 'string' || typeof item.value === 'number'
      ? String(item.value)
      : '—';
  };

  if (!selectedServer) {
    return (
      <VStack align="start" gap="4" py="6">
        <Heading as="h1" size="xl" color="app.fg">
          PowerDNS サーバを登録してください
        </Heading>
        <Text color="app.fg.muted" fontSize="sm" maxW="560px">
          接続先の PowerDNS Authoritative Server（HTTP API URL・API Key・AXFR/IXFR用 DNS ホスト/ポート）を登録すると、ゾーン管理と AXFR/IXFR 転送診断が利用できます。
        </Text>
        <Link to="/servers">
          <Button bg="#0F766E" color="white" _hover={{ bg: '#115E59' }}>
            <Server size={16} /> サーバ設定へ進む
          </Button>
        </Link>
      </VStack>
    );
  }

  return (
    <VStack align="stretch" gap="8" w="full" minW="0">
      {/* Page Header */}
      <Flex justify="space-between" align={{ base: 'stretch', md: 'flex-end' }} direction={{ base: 'column', md: 'row' }} gap="3" minW="0">
        <Box minW="0">
          <Heading as="h1" size={{ base: 'lg', md: 'xl' }} color="app.fg" wordBreak="break-word">
            {selectedServer.name}
          </Heading>
          <Text fontSize="xs" color="app.fg.subtle" className="mono" mt="1" wordBreak="break-all">
            API: {selectedServer.api_url} / DNS TCP: {selectedServer.dns_host}:
            {selectedServer.dns_port}
          </Text>
        </Box>
        <HStack gap="2" wrap="wrap">
          <RefreshButton onClick={refreshOverview} loading={refreshing} />
        </HStack>
      </Flex>

      {/* Flat Key-Value Metrics Strip (responsive) */}
      <Grid
        templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }}
        gap={{ base: '4', md: '6' }}
        py="4"
        borderTop="1px solid {colors.app.border}"
        borderBottom="1px solid {colors.app.border}"
        w="full"
        minW="0"
      >
        <Box minW="0">
          <Text fontSize="11px" fontWeight="600" color="app.fg.subtle" textTransform="uppercase">
            PowerDNS バージョン
          </Text>
          <Text fontSize={{ base: 'md', md: 'lg' }} fontWeight="700" mt="1" className="mono" color="app.fg" wordBreak="break-word">
            {info?.version || (infoQ.isLoading ? '...' : 'N/A')}
          </Text>
          <Text fontSize="xs" color="app.accent">
            {info?.daemon_type || 'authoritative'}
          </Text>
        </Box>

        <Box minW="0" borderLeft={{ lg: '1px solid {colors.app.border}' }} pl={{ lg: '6' }}>
          <Text fontSize="11px" fontWeight="600" color="app.fg.subtle" textTransform="uppercase">
            管理ゾーン数
          </Text>
          <Text fontSize={{ base: 'xl', md: '2xl' }} fontWeight="700" mt="0.5" className="mono" color="app.fg">
            {zones.length}
          </Text>
          <Text fontSize="xs" color="app.fg.subtle">
            DNSSEC 有効: {zones.filter((z) => z.dnssec).length}
          </Text>
        </Box>

        <Box minW="0" borderLeft={{ lg: '1px solid {colors.app.border}' }} pl={{ lg: '6' }}>
          <Text fontSize="11px" fontWeight="600" color="app.fg.subtle" textTransform="uppercase">
            UDP / TCP クエリ数
          </Text>
          <Text fontSize={{ base: 'xl', md: '2xl' }} fontWeight="700" mt="0.5" className="mono" color="app.fg" wordBreak="break-word">
            {statValue('udp-queries')}
          </Text>
          <Text fontSize="xs" color="app.fg.subtle" className="mono" wordBreak="break-word">
            TCP: {statValue('tcp-queries')}
          </Text>
        </Box>

        <Box minW="0" borderLeft={{ lg: '1px solid {colors.app.border}' }} pl={{ lg: '6' }}>
          <Text fontSize="11px" fontWeight="600" color="app.fg.subtle" textTransform="uppercase">
            Packet Cache Hit / Miss
          </Text>
          <Text fontSize={{ base: 'md', md: 'lg' }} fontWeight="700" mt="1" className="mono" color="app.fg" wordBreak="break-word">
            {statValue('packetcache-hit')} / {statValue('packetcache-miss')}
          </Text>
          <Text fontSize="xs" color="app.fg.subtle" className="mono">
            Uptime: {statValue('uptime')}s
          </Text>
        </Box>
      </Grid>

      {/* Flat Search & Cache Flush */}
      <Grid templateColumns={{ base: 'minmax(0, 1fr)', lg: '2fr 1fr' }} gap="8" w="full" minW="0">
        <Box minW="0">
          <Heading as="h2" size="md" mb="3">
            全ゾーン・レコード横断検索
          </Heading>
          <form onSubmit={handleSearch}>
            <HStack gap="2">
              <Input
                id="global-dns-search"
                size="sm"
                minW="0"
                className="mono"
                placeholder="例: api.example.com や 192.0.2.101"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <Button
                type="submit"
                size="sm"
                bg="#0F766E"
                color="white"
                _hover={{ bg: '#115E59' }}
                loading={searching}
                flexShrink={0}
              >
                <Search size={14} /> 検索
              </Button>
            </HStack>
          </form>

          {searchResults !== null && (
            <Box mt="4" overflowX="auto" w="full" maxW="100%">
              {searchResults.length === 0 ? (
                <Text fontSize="sm" color="app.fg.subtle">
                  一致するゾーンまたはレコードは見つかりませんでした。
                </Text>
              ) : (
                <Table.Root size="sm" minW="480px">
                  <Table.Header>
                    <Table.Row>
                      <Table.ColumnHeader>名前</Table.ColumnHeader>
                      <Table.ColumnHeader>種別</Table.ColumnHeader>
                      <Table.ColumnHeader>値</Table.ColumnHeader>
                      <Table.ColumnHeader>ゾーン</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {searchResults.map((item, idx) => (
                      <Table.Row key={`${item.name}-${idx}`}>
                        <Table.Cell className="mono" fontSize="xs" fontWeight="500">
                          {item.name}
                        </Table.Cell>
                        <Table.Cell>
                          <Badge size="xs" colorPalette={item.object_type === 'zone' ? 'teal' : 'blue'}>
                            {item.type || item.object_type}
                          </Badge>
                        </Table.Cell>
                        <Table.Cell className="mono" fontSize="xs" color="app.fg.secondary">
                          {item.content || '—'}
                        </Table.Cell>
                        <Table.Cell className="mono" fontSize="xs">
                          {item.zone_id ? (
                            <Link
                              to="/zones/$zoneId"
                              params={{ zoneId: item.zone_id }}
                              style={{ color: 'var(--chakra-colors-app-accent)', textDecoration: 'underline' }}
                            >
                              {item.zone || item.zone_id}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Root>
              )}
            </Box>
          )}
        </Box>

        <Box
          minW="0"
          borderTop={{ base: '1px solid {colors.app.border}', lg: 'none' }}
          pt={{ base: '6', lg: '0' }}
          borderLeft={{ lg: '1px solid {colors.app.border}' }}
          pl={{ lg: '8' }}
        >
          <Heading as="h2" size="md" mb="1.5">
            キャッシュクリア
          </Heading>
          <Text fontSize="xs" color="app.fg.subtle" mb="3">
            指定ドメインのキャッシュを即時破棄します（配下含む場合は末尾に{' '}
            <code className="mono">$</code>）。
          </Text>
          <form onSubmit={handleFlushCache}>
            <HStack gap="2">
              <Input
                className="mono"
                size="sm"
                minW="0"
                placeholder="例: example.com."
                value={flushDomain}
                onChange={(e) => setFlushDomain(e.target.value)}
              />
              <Button type="submit" variant="outline" size="sm" flexShrink={0}>
                <Eraser size={14} /> クリア
              </Button>
            </HStack>
          </form>
        </Box>
      </Grid>

      <Separator borderColor="app.border" />

      {/* Flat Zones Summary Table */}
      <Box minW="0" w="full">
        <Flex justify="space-between" align="center" mb="3" wrap="wrap" gap="2">
          <Heading as="h2" size="md">
            ゾーン一覧
          </Heading>
          <Link to="/zones" style={{ fontSize: '13px', color: 'var(--chakra-colors-app-accent)', fontWeight: 500 }}>
            すべて表示 →
          </Link>
        </Flex>
        {zonesQ.isLoading ? (
          <Spinner size="sm" color="app.accent" />
        ) : (
          <Box overflowX="auto" w="full" maxW="100%">
            <Table.Root size="sm" minW="540px">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>ゾーン</Table.ColumnHeader>
                <Table.ColumnHeader>種別</Table.ColumnHeader>
                <Table.ColumnHeader>SOA シリアル</Table.ColumnHeader>
                <Table.ColumnHeader>DNSSEC</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {zones.slice(0, 8).map((z) => (
                <Table.Row key={z.id} _hover={{ bg: 'app.bg.subtle' }}>
                  <Table.Cell className="mono" fontWeight="600">
                    <Link
                      to="/zones/$zoneId"
                      params={{ zoneId: z.id }}
                      style={{ color: 'var(--chakra-colors-app-accent)' }}
                    >
                      {z.name}
                    </Link>
                  </Table.Cell>
                  <Table.Cell>
                    <Badge size="xs" variant="subtle" colorPalette={z.kind === 'Master' ? 'teal' : z.kind === 'Slave' ? 'orange' : 'gray'}>
                      {z.kind}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell className="mono" fontSize="xs">
                    {z.serial}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge size="xs" colorPalette={z.dnssec ? 'green' : 'gray'}>
                      {z.dnssec ? 'Signed' : 'Unsigned'}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell textAlign="right">
                    <Link to="/zones/$zoneId" params={{ zoneId: z.id }}>
                      <Button size="xs" variant="ghost" color="app.accent">
                        詳細 →
                      </Button>
                    </Link>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
          </Box>
        )}
      </Box>
    </VStack>
  );
}
