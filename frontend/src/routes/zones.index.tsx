import { useCallback, useEffect, useMemo, useState } from 'react';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  HStack,
  Input,
  Separator,
  Spinner,
  Table,
  Tabs,
  Text,
  VStack,
} from '@chakra-ui/react';
import { Bell, Download, Layers, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import {
  apiFetch,
  ApiError,
  TransferPolicyGroupDto,
  TsigKey,
  Zone,
  ZoneBindImportResponse,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { CreateZoneModal } from '../components/CreateZoneModal';
import { ZoneFileImportModal } from '../components/ZoneFileImportModal';
import { TransferPolicyGroupsPanel } from '../components/TransferPolicyGroupsPanel';

export const Route = createFileRoute('/zones/')({
  validateSearch: (search: Record<string, unknown>): { tab?: 'zones' | 'groups' } => ({
    tab: search.tab === 'groups' ? 'groups' : undefined,
  }),
  component: ZonesPage,
});

function ZonesPage() {
  const { tab: initialTab } = Route.useSearch();
  const navigate = useNavigate();
  const { selectedServerId, session } = useAuth();
  const [zones, setZones] = useState<Zone[]>([]);
  const [policyGroups, setPolicyGroups] = useState<TransferPolicyGroupDto[]>([]);
  const [tsigKeys, setTsigKeys] = useState<TsigKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeTab = initialTab === 'groups' ? 'groups' : 'zones';
  const canWrite = session?.user.role === 'admin' || session?.user.role === 'operator';

  const loadZones = useCallback(async () => {
    if (!selectedServerId) return;
    setLoading(true);
    setError(null);
    try {
      const [list, groups, tkeys] = await Promise.all([
        apiFetch<Zone[]>(`/servers/${selectedServerId}/zones`),
        apiFetch<TransferPolicyGroupDto[]>(
          `/servers/${selectedServerId}/transfer-policy-groups`
        ).catch(() => []),
        apiFetch<TsigKey[]>(`/servers/${selectedServerId}/tsigkeys`).catch(() => []),
      ]);
      setZones(list);
      setPolicyGroups(groups);
      setTsigKeys(tkeys);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ゾーン一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [selectedServerId]);

  useEffect(() => {
    void loadZones();
  }, [loadZones]);

  const groupsByZone = useMemo(() => {
    const map = new Map<string, TransferPolicyGroupDto[]>();
    for (const g of policyGroups) {
      for (const zid of g.zone_ids) {
        const key = zid.toLowerCase();
        const arr = map.get(key) || [];
        arr.push(g);
        map.set(key, arr);
      }
    }
    return map;
  }, [policyGroups]);

  const handleCreateZone = async (payload: {
    name: string;
    kind: string;
    nameservers: string[];
    masters: string[];
    soa_edit_api: string;
    account?: string;
  }) => {
    await apiFetch(`/servers/${selectedServerId}/zones`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setNotice(`ゾーン ${payload.name} を作成しました。`);
    await loadZones();
  };

  const handleDeleteZone = async (zone: Zone) => {
    if (!window.confirm(`ゾーン ${zone.name} を完全に削除しますか？\n(機密操作のため再認証が求められる場合があります)`)) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/servers/${selectedServerId}/zones/${encodeURIComponent(zone.id)}`, {
        method: 'DELETE',
      });
      setNotice(`ゾーン ${zone.name} を削除しました。`);
      await loadZones();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ゾーン削除に失敗しました。');
    }
  };

  const handleNotify = async (zone: Zone) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ result: string }>(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zone.id)}/notify`,
        { method: 'PUT' }
      );
      setNotice(`${zone.name}: ${res.result}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'NOTIFY 送信に失敗しました。');
    }
  };

  const handleAxfrRetrieve = async (zone: Zone) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ result: string }>(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zone.id)}/axfr-retrieve`,
        { method: 'PUT' }
      );
      setNotice(`${zone.name} (AXFR Retrieve): ${res.result}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'AXFR Retrieve に失敗しました。');
    }
  };

  const filtered = zones.filter((z) => {
    if (kindFilter !== 'ALL' && z.kind !== kindFilter) return false;
    if (filter.trim() && !z.name.toLowerCase().includes(filter.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <VStack align="stretch" gap="6" w="full" minW="0">
      <Flex
        justify="space-between"
        align={{ base: 'stretch', md: 'flex-end' }}
        direction={{ base: 'column', md: 'row' }}
        gap="3"
        minW="0"
      >
        <Box minW="0">
          <Heading as="h1" size={{ base: 'lg', md: 'xl' }} color="#0F172A">
            ゾーン管理
          </Heading>
          <Text fontSize="sm" color="#64748B" mt="0.5">
            権威ゾーンの一覧・作成・転送ポリシーグループ一括適用・NOTIFY を管理します
          </Text>
        </Box>
        <HStack gap="2" wrap="wrap">
          <Button variant="ghost" size="sm" onClick={loadZones} loading={loading}>
            <RefreshCw size={14} /> 更新
          </Button>
          {canWrite && selectedServerId && (
            <>
              <Button
                id="import-zonefile-btn"
                size="sm"
                variant="outline"
                onClick={() => setImportOpen(true)}
              >
                <Upload size={14} /> ゾーンファイル読込
              </Button>
              <Button
                id="create-zone-btn"
                size="sm"
                bg="#0F766E"
                color="white"
                _hover={{ bg: '#115E59' }}
                onClick={() => setCreateOpen(true)}
              >
                <Plus size={14} /> 新規ゾーン作成
              </Button>
            </>
          )}
        </HStack>
      </Flex>

      {error && (
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Title wordBreak="break-word">{error}</Alert.Title>
        </Alert.Root>
      )}
      {notice && (
        <Alert.Root status="success">
          <Alert.Indicator />
          <Alert.Title wordBreak="break-word">{notice}</Alert.Title>
        </Alert.Root>
      )}

      <Tabs.Root
        value={activeTab}
        onValueChange={(d) => {
          void navigate({
            to: '/zones',
            search: d.value === 'groups' ? { tab: 'groups' } : {},
            replace: true,
          });
        }}
        variant="line"
        w="full"
        minW="0"
      >
        <Tabs.List
          borderBottom="1px solid #E2E8F0"
          overflowX="auto"
          overflowY="hidden"
          whiteSpace="nowrap"
          flexWrap="nowrap"
          w="full"
          maxW="100%"
        >
          <Tabs.Trigger value="zones" flexShrink={0}>
            ゾーン一覧 ({zones.length})
          </Tabs.Trigger>
          <Tabs.Trigger id="tab-transfer-policy-groups" value="groups" flexShrink={0}>
            <HStack gap="1.5">
              <Layers size={14} />
              <Text>転送ポリシーグループ ({policyGroups.length})</Text>
            </HStack>
          </Tabs.Trigger>
        </Tabs.List>

        <Box pt="5" w="full" minW="0">
          <Tabs.Content value="zones">
            <VStack align="stretch" gap="4" w="full" minW="0">
              <HStack gap="3" wrap="wrap" w="full">
                <Input
                  id="zone-filter-input"
                  w={{ base: 'full', sm: '280px' }}
                  size="sm"
                  placeholder="ゾーン名で絞り込み..."
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <Box w={{ base: 'full', sm: '180px' }}>
                  <select
                    className="select-native"
                    style={{ height: '32px', fontSize: '13px' }}
                    value={kindFilter}
                    onChange={(e) => setKindFilter(e.target.value)}
                  >
                    <option value="ALL">すべての種別</option>
                    <option value="Master">Master (Primary)</option>
                    <option value="Native">Native</option>
                    <option value="Slave">Slave (Secondary)</option>
                    <option value="Producer">Producer (Catalog)</option>
                    <option value="Consumer">Consumer (Catalog)</option>
                  </select>
                </Box>
                <Text fontSize="xs" color="#64748B" ml={{ sm: 'auto' }} className="mono">
                  {filtered.length} / {zones.length} zones
                </Text>
              </HStack>

              {loading ? (
                <Spinner size="sm" color="#0F766E" />
              ) : (
                <Box overflowX="auto" w="full" maxW="100%">
                  <Table.Root size="sm" minW="680px">
                    <Table.Header>
                      <Table.Row>
                        <Table.ColumnHeader>ゾーン名</Table.ColumnHeader>
                        <Table.ColumnHeader>種別</Table.ColumnHeader>
                        <Table.ColumnHeader>ポリシーグループ</Table.ColumnHeader>
                        <Table.ColumnHeader>SOA シリアル</Table.ColumnHeader>
                        <Table.ColumnHeader>Notified</Table.ColumnHeader>
                        <Table.ColumnHeader>DNSSEC</Table.ColumnHeader>
                        <Table.ColumnHeader textAlign="right">アクション</Table.ColumnHeader>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {filtered.map((z) => {
                        const matchedGroups =
                          groupsByZone.get((z.id || z.name).toLowerCase()) || [];
                        return (
                          <Table.Row key={z.id} _hover={{ bg: '#F8FAFC' }}>
                            <Table.Cell className="mono" fontWeight="600">
                              <Link
                                to="/zones/$zoneId"
                                params={{ zoneId: z.id }}
                                style={{ color: '#0F766E' }}
                              >
                                {z.name}
                              </Link>
                            </Table.Cell>
                            <Table.Cell>
                              <Badge
                                size="xs"
                                colorPalette={
                                  z.kind === 'Master'
                                    ? 'teal'
                                    : z.kind === 'Slave'
                                      ? 'orange'
                                      : 'gray'
                                }
                              >
                                {z.kind}
                              </Badge>
                            </Table.Cell>
                            <Table.Cell>
                              {matchedGroups.length > 0 ? (
                                <HStack gap="1" wrap="wrap">
                                  {matchedGroups.map((g) => (
                                    <Badge key={g.id} size="xs" colorPalette="blue" variant="subtle">
                                      {g.name}
                                    </Badge>
                                  ))}
                                </HStack>
                              ) : (
                                <Text fontSize="xs" color="#94A3B8">
                                  —
                                </Text>
                              )}
                            </Table.Cell>
                            <Table.Cell className="mono" fontSize="xs">
                              {z.serial}
                            </Table.Cell>
                            <Table.Cell className="mono" fontSize="xs" color="#64748B">
                              {z.notified_serial || '—'}
                            </Table.Cell>
                            <Table.Cell>
                              <Badge size="xs" colorPalette={z.dnssec ? 'green' : 'gray'}>
                                {z.dnssec ? 'ON' : 'OFF'}
                              </Badge>
                            </Table.Cell>
                            <Table.Cell textAlign="right">
                              <HStack justify="flex-end" gap="1.5">
                                <Link to="/zones/$zoneId" params={{ zoneId: z.id }}>
                                  <Button size="xs" variant="ghost" color="#0F766E">
                                    編集
                                  </Button>
                                </Link>
                                {canWrite && z.kind === 'Master' && (
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    title="セカンダリへ DNS NOTIFY を送信"
                                    onClick={() => handleNotify(z)}
                                  >
                                    <Bell size={13} />
                                  </Button>
                                )}
                                {canWrite && z.kind === 'Slave' && (
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    title="プライマリから AXFR Retrieve"
                                    onClick={() => handleAxfrRetrieve(z)}
                                  >
                                    <Download size={13} />
                                  </Button>
                                )}
                                {canWrite && (
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    colorPalette="red"
                                    title="ゾーン削除 (要再認証)"
                                    onClick={() => handleDeleteZone(z)}
                                  >
                                    <Trash2 size={13} />
                                  </Button>
                                )}
                              </HStack>
                            </Table.Cell>
                          </Table.Row>
                        );
                      })}
                      {filtered.length === 0 && (
                        <Table.Row>
                          <Table.Cell colSpan={7} textAlign="center" py="8" color="#64748B">
                            該当するゾーンがありません。
                          </Table.Cell>
                        </Table.Row>
                      )}
                    </Table.Body>
                  </Table.Root>
                </Box>
              )}
            </VStack>
          </Tabs.Content>

          <Tabs.Content value="groups" w="full">
            {selectedServerId && (
              <TransferPolicyGroupsPanel
                serverId={selectedServerId}
                groups={policyGroups}
                zones={zones}
                tsigKeys={tsigKeys}
                canWrite={canWrite}
                onChanged={loadZones}
              />
            )}
          </Tabs.Content>
        </Box>
      </Tabs.Root>

      <Separator borderColor="transparent" />

      <CreateZoneModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateZone}
      />

      {selectedServerId && (
        <ZoneFileImportModal
          open={importOpen}
          serverId={selectedServerId}
          onClose={() => setImportOpen(false)}
          onImported={async (res: ZoneBindImportResponse) => {
            setNotice(
              `ゾーン ${res.zone.name} をインポートしました (${res.imported_rrsets} RRsets / ${res.imported_records} records)。`
            );
            await loadZones();
          }}
        />
      )}
    </VStack>
  );
}
