import React, { useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Box,
  Button,
  Field,
  Grid,
  Heading,
  HStack,
  Input,
  Separator,
  Table,
  Text,
  VStack,
} from '@chakra-ui/react';
import { CheckCircle2, Plus, Server, Trash2 } from 'lucide-react';
import { apiFetch, ApiError, PdnsServerInfo } from '../api/client';
import { useAuth } from '../context/AuthContext';

export const Route = createFileRoute('/servers')({
  component: ServersPage,
});

function ServersPage() {
  const { servers, refreshServers, setSelectedServerId, session } = useAuth();
  const isAdmin = session?.user.role === 'admin';

  const [name, setName] = useState('');
  const [apiUrl, setApiUrl] = useState('http://127.0.0.1:8081');
  const [apiKey, setApiKey] = useState('');
  const [serverId, setServerId] = useState('localhost');
  const [dnsHost, setDnsHost] = useState('127.0.0.1');
  const [dnsPort, setDnsPort] = useState('5353');
  const [isDefault, setIsDefault] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const created = await apiFetch<{ id: string; name: string }>('/servers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          api_url: apiUrl,
          api_key: apiKey,
          server_id: serverId,
          dns_host: dnsHost,
          dns_port: parseInt(dnsPort, 10) || 53,
          is_default: isDefault,
        }),
      });
      setNotice(`PowerDNS サーバ "${created.name}" を登録しました (API Key は AES-256-GCM で暗号化保存)。`);
      setName('');
      setApiKey('');
      await refreshServers();
      setSelectedServerId(created.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'サーバの登録に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestResults((prev) => ({ ...prev, [id]: '接続確認中...' }));
    try {
      const info = await apiFetch<PdnsServerInfo>(`/servers/${id}/info`);
      setTestResults((prev) => ({
        ...prev,
        [id]: `OK: ${info.daemon_type || 'authoritative'} v${info.version || '?'}`,
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [id]: `Error: ${err instanceof ApiError ? err.message : '接続失敗'}`,
      }));
    }
  };

  const handleDelete = async (id: string, srvName: string) => {
    if (!window.confirm(`サーバ設定 "${srvName}" を削除しますか？`)) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/servers/${id}`, { method: 'DELETE' });
      setNotice(`サーバ設定 "${srvName}" を削除しました。`);
      await refreshServers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  };

  return (
    <VStack align="stretch" gap="7" w="full" minW="0">
      <Box minW="0">
        <Heading as="h1" size={{ base: 'lg', md: 'xl' }} color="#0F172A">
          PowerDNS サーバ設定
        </Heading>
        <Text fontSize="sm" color="#64748B" mt="0.5">
          複数の PowerDNS Authoritative Server 接続先（HTTP API + AXFR/IXFR 用 TCP DNS）を管理します。API Key は SQLite 内に AES-256-GCM で暗号化保存されます。
        </Text>
      </Box>

      <Separator borderColor="#E2E8F0" />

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

      {isAdmin && (
        <Box minW="0" w="full">
          <Heading as="h2" size="sm" mb="4" color="#334155">
            PowerDNS サーバを追加
          </Heading>
          <form onSubmit={handleAdd}>
            <VStack align="stretch" gap="4" minW="0">
              <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: '1fr 1.5fr 1.5fr' }} gap="4" w="full">
                <Field.Root required minW="0">
                  <Field.Label fontSize="xs">表示名</Field.Label>
                  <Input
                    id="srv-name-input"
                    size="sm"
                    placeholder="Primary Auth (Tokyo)"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field.Root>
                <Field.Root required minW="0">
                  <Field.Label fontSize="xs">PowerDNS HTTP API URL</Field.Label>
                  <Input
                    id="srv-url-input"
                    size="sm"
                    className="mono"
                    placeholder="http://127.0.0.1:8081"
                    value={apiUrl}
                    onChange={(e) => setApiUrl(e.target.value)}
                  />
                </Field.Root>
                <Field.Root required minW="0">
                  <Field.Label fontSize="xs">X-API-Key</Field.Label>
                  <Input
                    id="srv-apikey-input"
                    size="sm"
                    type="password"
                    className="mono"
                    placeholder="PowerDNS API Key"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                </Field.Root>
              </Grid>

              <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: '1fr 1.5fr 1fr auto' }} gap="4" alignItems="end" w="full">
                <Field.Root minW="0">
                  <Field.Label fontSize="xs">Server ID</Field.Label>
                  <Input
                    size="sm"
                    className="mono"
                    value={serverId}
                    onChange={(e) => setServerId(e.target.value)}
                  />
                </Field.Root>
                <Field.Root minW="0">
                  <Field.Label fontSize="xs">DNS TCP ホスト (AXFR/IXFR用)</Field.Label>
                  <Input
                    id="srv-dnshost-input"
                    size="sm"
                    className="mono"
                    value={dnsHost}
                    onChange={(e) => setDnsHost(e.target.value)}
                  />
                </Field.Root>
                <Field.Root minW="0">
                  <Field.Label fontSize="xs">DNS TCP ポート</Field.Label>
                  <Input
                    id="srv-dnsport-input"
                    size="sm"
                    type="number"
                    className="mono"
                    value={dnsPort}
                    onChange={(e) => setDnsPort(e.target.value)}
                  />
                </Field.Root>
                <Button
                  id="srv-add-submit"
                  type="submit"
                  size="sm"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={submitting}
                >
                  <Plus size={14} /> 登録
                </Button>
              </Grid>

              <HStack gap="2">
                <input
                  id="srv-default-checkbox"
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                />
                <label htmlFor="srv-default-checkbox" style={{ fontSize: '13px', color: '#475569' }}>
                  デフォルトの接続先サーバとして設定
                </label>
              </HStack>
            </VStack>
          </form>
        </Box>
      )}

      <Separator borderColor="#E2E8F0" />

      <Box minW="0" w="full">
        <Heading as="h2" size="sm" mb="3" color="#334155">
          登録済みサーバ一覧
        </Heading>
        <Box overflowX="auto" w="full" maxW="100%">
          <Table.Root size="sm" minW="640px">
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader>名前</Table.ColumnHeader>
              <Table.ColumnHeader>HTTP API URL</Table.ColumnHeader>
              <Table.ColumnHeader>DNS TCP (AXFR/IXFR)</Table.ColumnHeader>
              <Table.ColumnHeader>接続ステータス</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {servers.map((srv) => (
              <Table.Row key={srv.id} _hover={{ bg: '#F8FAFC' }}>
                <Table.Cell fontWeight="600" fontSize="sm">
                  <HStack gap="2">
                    <Server size={14} color="#0F766E" />
                    <Text>{srv.name}</Text>
                    {srv.is_default && (
                      <Badge size="xs" colorPalette="teal">
                        Default
                      </Badge>
                    )}
                  </HStack>
                </Table.Cell>
                <Table.Cell className="mono" fontSize="xs">
                  {srv.api_url} ({srv.server_id})
                </Table.Cell>
                <Table.Cell className="mono" fontSize="xs">
                  {srv.dns_host}:{srv.dns_port}
                </Table.Cell>
                <Table.Cell fontSize="xs" className="mono">
                  {testResults[srv.id] ? (
                    <Text color={testResults[srv.id].startsWith('OK') ? '#059669' : '#DC2626'}>
                      {testResults[srv.id]}
                    </Text>
                  ) : (
                    <Text color="#94A3B8">—</Text>
                  )}
                </Table.Cell>
                <Table.Cell textAlign="right">
                  <HStack justify="flex-end" gap="1.5">
                    <Button size="xs" variant="ghost" color="#0F766E" onClick={() => handleTest(srv.id)}>
                      <CheckCircle2 size={13} /> 接続テスト
                    </Button>
                    {isAdmin && (
                      <Button
                        size="xs"
                        variant="ghost"
                        colorPalette="red"
                        onClick={() => handleDelete(srv.id, srv.name)}
                      >
                        <Trash2 size={13} />
                      </Button>
                    )}
                  </HStack>
                </Table.Cell>
              </Table.Row>
            ))}
            {servers.length === 0 && (
              <Table.Row>
                <Table.Cell colSpan={5} textAlign="center" py="6" color="#64748B">
                  サーバが登録されていません。上のフォームから PowerDNS サーバを追加してください。
                </Table.Cell>
              </Table.Row>
            )}
          </Table.Body>
        </Table.Root>
        </Box>
      </Box>
    </VStack>
  );
}
