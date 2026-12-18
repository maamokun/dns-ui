import React, { useCallback, useEffect, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Box,
  Button,
  Field,
  Flex,
  Grid,
  Heading,
  HStack,
  Input,
  Separator,
  Spinner,
  Table,
  Tabs,
  Text,
  Textarea,
  VStack,
} from '@chakra-ui/react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Download,
  History,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  AxfrResult,
  IxfrResult,
  TransferDetailResponse,
  TransferHistorySummary,
  TsigKey,
  Zone,
} from '../api/client';
import { useAuth } from '../context/AuthContext';

export const Route = createFileRoute('/transfers')({
  validateSearch: (search: Record<string, unknown>): { zone?: string } => ({
    zone: typeof search.zone === 'string' ? search.zone : undefined,
  }),
  component: TransfersPage,
});

function TransfersPage() {
  const { zone: initialZone } = Route.useSearch();
  const { selectedServerId, selectedServer, session } = useAuth();

  const [mode, setMode] = useState<'AXFR' | 'IXFR'>('AXFR');
  const [zones, setZones] = useState<Zone[]>([]);
  const [tsigKeys, setTsigKeys] = useState<TsigKey[]>([]);
  const [zoneName, setZoneName] = useState(initialZone || '');
  const [clientSerial, setClientSerial] = useState('');
  const [hostOverride, setHostOverride] = useState('');
  const [portOverride, setPortOverride] = useState('');

  // TSIG options
  const [tsigMode, setTsigMode] = useState<'none' | 'pdns' | 'manual'>('none');
  const [selectedTsigKeyId, setSelectedTsigKeyId] = useState('');
  const [manualTsigName, setManualTsigName] = useState('');
  const [manualTsigAlg, setManualTsigAlg] = useState('hmac-sha256');
  const [manualTsigSecret, setManualTsigSecret] = useState('');

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeAxfr, setActiveAxfr] = useState<{
    result: AxfrResult;
    bindZone: string;
  } | null>(null);
  const [activeIxfr, setActiveIxfr] = useState<{
    result: IxfrResult;
    bindZone: string | null;
  } | null>(null);

  const [history, setHistory] = useState<TransferHistorySummary[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const canWrite = session?.user.role === 'admin' || session?.user.role === 'operator';

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const list = await apiFetch<TransferHistorySummary[]>('/transfers?limit=40');
      setHistory(list);
    } catch {
      // ignore
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (!selectedServerId) return;
    Promise.all([
      apiFetch<Zone[]>(`/servers/${selectedServerId}/zones`).catch(() => []),
      apiFetch<TsigKey[]>(`/servers/${selectedServerId}/tsigkeys`).catch(() => []),
    ]).then(([zList, kList]) => {
      setZones(zList);
      setTsigKeys(kList);
      if (!zoneName && zList.length > 0) {
        setZoneName(zList[0].name);
      }
    });
  }, [selectedServerId]);

  useEffect(() => {
    if (initialZone) setZoneName(initialZone);
  }, [initialZone]);

  const buildTsigPayload = () => {
    if (tsigMode === 'pdns' && selectedTsigKeyId) {
      return { pdns_key_id: selectedTsigKeyId };
    }
    if (tsigMode === 'manual' && manualTsigName.trim() && manualTsigSecret.trim()) {
      return {
        name: manualTsigName.trim(),
        algorithm: manualTsigAlg,
        secret_base64: manualTsigSecret.trim(),
      };
    }
    return undefined;
  };

  const handleRunTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!zoneName.trim()) {
      setError('ゾーン名を入力してください。');
      return;
    }
    setError(null);
    setRunning(true);
    setActiveAxfr(null);
    setActiveIxfr(null);

    try {
      const basePayload = {
        server_id: selectedServerId || undefined,
        zone: zoneName.trim(),
        host: hostOverride.trim() || undefined,
        port: portOverride.trim() ? parseInt(portOverride, 10) : undefined,
        tsig: buildTsigPayload(),
      };

      if (mode === 'AXFR') {
        const res = await apiFetch<{
          transfer_id: string;
          result: AxfrResult;
          bind_zone: string;
        }>('/transfers/axfr', {
          method: 'POST',
          body: JSON.stringify(basePayload),
        });
        setActiveAxfr({ result: res.result, bindZone: res.bind_zone });
      } else {
        const parsedSerial = clientSerial.trim() ? parseInt(clientSerial.trim(), 10) : undefined;
        const res = await apiFetch<{
          transfer_id: string;
          result: IxfrResult;
          bind_zone: string | null;
        }>('/transfers/ixfr', {
          method: 'POST',
          body: JSON.stringify({
            ...basePayload,
            client_serial: parsedSerial,
          }),
        });
        setActiveIxfr({ result: res.result, bindZone: res.bind_zone });
      }
      await loadHistory();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ゾーン転送に失敗しました。');
      await loadHistory();
    } finally {
      setRunning(false);
    }
  };

  const handleInspectHistory = async (id: string) => {
    setError(null);
    try {
      const detail = await apiFetch<TransferDetailResponse>(`/transfers/${id}`);
      if (detail.summary.status === 'error') {
        setError(detail.summary.error_message || 'この転送はエラーで終了しました。');
        return;
      }
      if (detail.summary.transfer_type === 'AXFR') {
        setActiveIxfr(null);
        setActiveAxfr({
          result: detail.result as AxfrResult,
          bindZone: detail.bind_zone || '',
        });
      } else {
        setActiveAxfr(null);
        setActiveIxfr({
          result: detail.result as IxfrResult,
          bindZone: detail.bind_zone,
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '履歴の読み込みに失敗しました。');
    }
  };

  const handleDeleteHistory = async (id: string) => {
    try {
      await apiFetch(`/transfers/${id}`, { method: 'DELETE' });
      await loadHistory();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  };

  const downloadBind = (zone: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${zone}zone`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <VStack align="stretch" gap="8" w="full" minW="0">
      <Box minW="0">
        <Heading as="h1" size={{ base: 'lg', md: 'xl' }} color="#0F172A">
          AXFR / IXFR ゾーン転送
        </Heading>
        <Text fontSize="sm" color="#64748B" mt="0.5">
          RFC 5936 (AXFR) / RFC 1995 (IXFR) / RFC 2845 (TSIG) 準拠の TCP DNS ゾーン転送クライアント・差分ビューア
        </Text>
      </Box>

      <Separator borderColor="#E2E8F0" />

      {error && (
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Title wordBreak="break-word">{error}</Alert.Title>
        </Alert.Root>
      )}

      {/* Flat Transfer Runner Form */}
      <form onSubmit={handleRunTransfer}>
        <VStack align="stretch" gap="5" w="full" minW="0">
          <HStack gap="2" wrap="wrap">
            <Button
              id="mode-axfr-btn"
              size="sm"
              bg={mode === 'AXFR' ? '#0F766E' : 'transparent'}
              color={mode === 'AXFR' ? 'white' : '#334155'}
              variant={mode === 'AXFR' ? 'solid' : 'outline'}
              onClick={() => setMode('AXFR')}
            >
              AXFR (完全ゾーン転送)
            </Button>
            <Button
              id="mode-ixfr-btn"
              size="sm"
              bg={mode === 'IXFR' ? '#0F766E' : 'transparent'}
              color={mode === 'IXFR' ? 'white' : '#334155'}
              variant={mode === 'IXFR' ? 'solid' : 'outline'}
              onClick={() => setMode('IXFR')}
            >
              IXFR (増分ゾーン転送)
            </Button>
          </HStack>

          <Grid
            templateColumns={{ base: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: '2fr 1.2fr 1fr 1fr' }}
            gap="4"
            alignItems="end"
            w="full"
          >
            <Field.Root required minW="0">
              <Field.Label fontSize="xs">
                対象ゾーン名 (FQDN)
              </Field.Label>
              <Input
                id="transfer-zone-input"
                size="sm"
                className="mono"
                placeholder="example.com."
                list="pdns-zones-datalist"
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
              />
              <datalist id="pdns-zones-datalist">
                {zones.map((z) => (
                  <option key={z.id} value={z.name} />
                ))}
              </datalist>
            </Field.Root>

            {mode === 'IXFR' && (
              <Field.Root minW="0">
                <Field.Label fontSize="xs">
                  SOA シリアル (IXFR)
                </Field.Label>
                <Input
                  id="ixfr-serial-input"
                  size="sm"
                  className="mono"
                  type="number"
                  placeholder="空欄で前回履歴を使用"
                  value={clientSerial}
                  onChange={(e) => setClientSerial(e.target.value)}
                />
              </Field.Root>
            )}

            <Field.Root minW="0">
              <Field.Label fontSize="xs">
                DNS ホスト (上書き)
              </Field.Label>
              <Input
                size="sm"
                className="mono"
                placeholder={selectedServer ? selectedServer.dns_host : '127.0.0.1'}
                value={hostOverride}
                onChange={(e) => setHostOverride(e.target.value)}
              />
            </Field.Root>

            <Field.Root minW="0">
              <Field.Label fontSize="xs">
                TCP ポート (上書き)
              </Field.Label>
              <Input
                size="sm"
                className="mono"
                type="number"
                placeholder={selectedServer ? String(selectedServer.dns_port) : '53'}
                value={portOverride}
                onChange={(e) => setPortOverride(e.target.value)}
              />
            </Field.Root>
          </Grid>

          {/* Flat TSIG Row */}
          <VStack align="stretch" gap="3" pt="2" minW="0">
            <HStack gap="2.5" wrap="wrap">
              <Text fontSize="xs" fontWeight="600" color="#475569">
                TSIG 認証 (RFC 2845):
              </Text>
              <HStack gap="1.5" wrap="wrap">
                {(['none', 'pdns', 'manual'] as const).map((tm) => (
                  <Button
                    key={tm}
                    size="xs"
                    variant={tsigMode === tm ? 'solid' : 'outline'}
                    bg={tsigMode === tm ? '#0F766E' : 'transparent'}
                    color={tsigMode === tm ? 'white' : '#334155'}
                    onClick={() => setTsigMode(tm)}
                  >
                    {tm === 'none'
                      ? '署名なし'
                      : tm === 'pdns'
                        ? 'PowerDNS 登録鍵'
                        : '手動指定'}
                  </Button>
                ))}
              </HStack>
            </HStack>

            {tsigMode === 'pdns' && (
              <Box maxW="360px" w="full">
                <select
                  id="transfer-tsig-select"
                  className="select-native mono"
                  style={{ height: '34px', fontSize: '13px' }}
                  value={selectedTsigKeyId}
                  onChange={(e) => setSelectedTsigKeyId(e.target.value)}
                >
                  <option value="">-- TSIG 鍵を選択 --</option>
                  {tsigKeys.map((k) => (
                    <option key={k.name} value={k.id || k.name}>
                      {k.name} ({k.algorithm})
                    </option>
                  ))}
                </select>
              </Box>
            )}

            {tsigMode === 'manual' && (
              <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: '1fr 1fr 2fr' }} gap="3" w="full">
                <Input
                  size="sm"
                  className="mono"
                  placeholder="transfer-key."
                  value={manualTsigName}
                  onChange={(e) => setManualTsigName(e.target.value)}
                />
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={manualTsigAlg}
                  onChange={(e) => setManualTsigAlg(e.target.value)}
                >
                  <option value="hmac-sha256">hmac-sha256</option>
                  <option value="hmac-sha384">hmac-sha384</option>
                  <option value="hmac-sha512">hmac-sha512</option>
                  <option value="hmac-sha1">hmac-sha1</option>
                </select>
                <Input
                  size="sm"
                  type="password"
                  className="mono"
                  placeholder="Base64 Secret"
                  value={manualTsigSecret}
                  onChange={(e) => setManualTsigSecret(e.target.value)}
                />
              </Grid>
            )}
          </VStack>

          <Flex justify="space-between" align="center" wrap="wrap" gap="3" pt="1">
            <Text fontSize="xs" color="#64748B" wordBreak="break-all">
              実行先:{' '}
              <code className="mono">
                {hostOverride || selectedServer?.dns_host || '未指定'}:
                {portOverride || selectedServer?.dns_port || 53}
              </code>{' '}
              (TCP)
            </Text>
            <Button
              id="run-transfer-btn"
              type="submit"
              size="sm"
              bg="#0F766E"
              color="white"
              _hover={{ bg: '#115E59' }}
              loading={running}
            >
              <Play size={14} /> {mode} を実行
            </Button>
          </Flex>
        </VStack>
      </form>

      {/* Active AXFR Result */}
      {activeAxfr && (
        <>
          <Separator borderColor="#E2E8F0" />
          <Box minW="0" w="full">
            <Flex justify="space-between" align="center" mb="4" wrap="wrap" gap="2">
              <HStack gap="2.5" wrap="wrap">
                <ArrowLeftRight size={17} color="#0F766E" />
                <Heading as="h2" size="md" className="mono" wordBreak="break-all">
                  AXFR 結果: {activeAxfr.result.zone}
                </Heading>
                <Badge colorPalette="teal" className="mono">
                  Serial {activeAxfr.result.soa_serial ?? '—'}
                </Badge>
                <Badge colorPalette="blue">{activeAxfr.result.records.length} records</Badge>
                {activeAxfr.result.tsig_verified && (
                  <Badge colorPalette="green">
                    <ShieldCheck size={12} /> TSIG Verified
                  </Badge>
                )}
                <Text fontSize="xs" color="#64748B" className="mono">
                  {activeAxfr.result.duration_ms}ms / {activeAxfr.result.messages_received} msg
                </Text>
              </HStack>

              <HStack gap="2" wrap="wrap">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => navigator.clipboard.writeText(activeAxfr.bindZone)}
                >
                  <Copy size={13} /> BIND コピー
                </Button>
                <Button
                  size="xs"
                  bg="#0F766E"
                  color="white"
                  onClick={() => downloadBind(activeAxfr.result.zone, activeAxfr.bindZone)}
                >
                  <Download size={13} /> .zone 保存
                </Button>
              </HStack>
            </Flex>

            <Tabs.Root defaultValue="table" variant="line" w="full" minW="0">
              <Tabs.List
                mb="3"
                borderBottom="1px solid #E2E8F0"
                overflowX="auto"
                overflowY="hidden"
                whiteSpace="nowrap"
                flexWrap="nowrap"
              >
                <Tabs.Trigger value="table" flexShrink={0}>
                  レコード一覧
                </Tabs.Trigger>
                <Tabs.Trigger value="bind" flexShrink={0}>
                  BIND ゾーンファイル
                </Tabs.Trigger>
              </Tabs.List>

              <Tabs.Content value="table">
                <Box overflowX="auto" maxH="440px" overflowY="auto" w="full" maxW="100%">
                  <Table.Root size="sm" minW="540px">
                    <Table.Header>
                      <Table.Row>
                        <Table.ColumnHeader>Name</Table.ColumnHeader>
                        <Table.ColumnHeader>TTL</Table.ColumnHeader>
                        <Table.ColumnHeader>Class</Table.ColumnHeader>
                        <Table.ColumnHeader>Type</Table.ColumnHeader>
                        <Table.ColumnHeader>RDATA</Table.ColumnHeader>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {activeAxfr.result.records.map((rec, idx) => (
                        <Table.Row key={idx}>
                          <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                            {rec.name}
                          </Table.Cell>
                          <Table.Cell className="mono" fontSize="xs" color="#64748B">
                            {rec.ttl}
                          </Table.Cell>
                          <Table.Cell className="mono" fontSize="xs">
                            {rec.class}
                          </Table.Cell>
                          <Table.Cell>
                            <Badge size="xs" className="mono" colorPalette="teal">
                              {rec.rtype}
                            </Badge>
                          </Table.Cell>
                          <Table.Cell className="mono" fontSize="xs" wordBreak="break-all">
                            {rec.content}
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Root>
                </Box>
              </Tabs.Content>

              <Tabs.Content value="bind">
                <Textarea
                  readOnly
                  className="mono"
                  fontSize="xs"
                  rows={14}
                  bg="#F8FAFC"
                  value={activeAxfr.bindZone}
                />
              </Tabs.Content>
            </Tabs.Root>
          </Box>
        </>
      )}

      {/* Active IXFR Result */}
      {activeIxfr && (
        <>
          <Separator borderColor="#E2E8F0" />
          <Box minW="0" w="full">
            <Flex justify="space-between" align="center" mb="4" wrap="wrap" gap="2">
              <HStack gap="2.5" wrap="wrap">
                <ArrowLeftRight size={17} color="#0F766E" />
                <Heading as="h2" size="md" className="mono" wordBreak="break-all">
                  IXFR 結果: {activeIxfr.result.zone}
                </Heading>
                <Badge colorPalette="teal" className="mono">
                  {activeIxfr.result.client_serial} → {activeIxfr.result.server_serial ?? '—'}
                </Badge>
                {activeIxfr.result.status === 'up_to_date' && (
                  <Badge colorPalette="green">最新 (Up-to-Date)</Badge>
                )}
                {activeIxfr.result.fallback_to_axfr && (
                  <Badge colorPalette="orange">AXFR フォールバック応答 (RFC 1995)</Badge>
                )}
                {!activeIxfr.result.fallback_to_axfr && activeIxfr.result.status === 'success' && (
                  <>
                    <Badge colorPalette="green">+{activeIxfr.result.added.length} 追加</Badge>
                    <Badge colorPalette="red">-{activeIxfr.result.removed.length} 削除</Badge>
                  </>
                )}
                {activeIxfr.result.tsig_verified && (
                  <Badge colorPalette="green">
                    <ShieldCheck size={12} /> TSIG Verified
                  </Badge>
                )}
                <Text fontSize="xs" color="#64748B" className="mono">
                  {activeIxfr.result.duration_ms}ms
                </Text>
              </HStack>
            </Flex>

            {activeIxfr.result.status === 'up_to_date' ? (
              <Alert.Root status="success">
                <CheckCircle2 size={18} />
                <Alert.Title ml="2">
                  ゾーンは最新です（クライアントシリアル {activeIxfr.result.client_serial} ≥ サーバシリアル{' '}
                  {activeIxfr.result.server_serial}）。差分はありません。
                </Alert.Title>
              </Alert.Root>
            ) : activeIxfr.result.fallback_to_axfr ? (
              <VStack align="stretch" gap="3">
                <Alert.Root status="warning" size="sm">
                  <Alert.Indicator />
                  <Alert.Title>
                    サーバに指定シリアルからの差分履歴が存在しないため、RFC 1995 に従い完全ゾーン転送 (AXFR 相当: {activeIxfr.result.full_records.length} 件) として応答されました。
                  </Alert.Title>
                </Alert.Root>
                {activeIxfr.bindZone && (
                  <Textarea
                    readOnly
                    className="mono"
                    fontSize="xs"
                    rows={12}
                    bg="#F8FAFC"
                    value={activeIxfr.bindZone}
                  />
                )}
              </VStack>
            ) : (
              <VStack align="stretch" gap="4" minW="0">
                {activeIxfr.result.sequences.map((seq, idx) => (
                  <Box key={idx} minW="0" w="full">
                    <Text fontSize="xs" fontWeight="600" className="mono" color="#475569" mb="2">
                      Delta #{idx + 1}: Serial {seq.from_serial} → {seq.to_serial}
                    </Text>
                    <Box overflowX="auto" w="full" maxW="100%" borderTop="1px solid #E2E8F0">
                      <Table.Root size="sm" minW="540px">
                        <Table.Body>
                          {seq.deleted.map((rec, i) => (
                            <Table.Row key={`del-${i}`} bg="#FEF2F2">
                              <Table.Cell w="36px" fontWeight="700" color="#DC2626" className="mono">
                                -
                              </Table.Cell>
                              <Table.Cell className="mono" fontSize="xs" color="#991B1B">
                                {rec.name}
                              </Table.Cell>
                              <Table.Cell className="mono" fontSize="xs" color="#991B1B">
                                {rec.ttl}
                              </Table.Cell>
                              <Table.Cell>
                                <Badge size="xs" colorPalette="red" className="mono">
                                  {rec.rtype}
                                </Badge>
                              </Table.Cell>
                              <Table.Cell className="mono" fontSize="xs" color="#991B1B">
                                {rec.content}
                              </Table.Cell>
                            </Table.Row>
                          ))}
                          {seq.added.map((rec, i) => (
                            <Table.Row key={`add-${i}`} bg="#F0FDF4">
                              <Table.Cell w="36px" fontWeight="700" color="#16A34A" className="mono">
                                +
                              </Table.Cell>
                              <Table.Cell className="mono" fontSize="xs" color="#166534">
                                {rec.name}
                              </Table.Cell>
                              <Table.Cell className="mono" fontSize="xs" color="#166534">
                                {rec.ttl}
                              </Table.Cell>
                              <Table.Cell>
                                <Badge size="xs" colorPalette="green" className="mono">
                                  {rec.rtype}
                                </Badge>
                              </Table.Cell>
                              <Table.Cell className="mono" fontSize="xs" color="#166534">
                                {rec.content}
                              </Table.Cell>
                            </Table.Row>
                          ))}
                        </Table.Body>
                      </Table.Root>
                    </Box>
                  </Box>
                ))}
              </VStack>
            )}
          </Box>
        </>
      )}

      <Separator borderColor="#E2E8F0" />

      {/* Persistent Transfer History */}
      <Box minW="0" w="full">
        <HStack justify="space-between" mb="3" wrap="wrap" gap="2">
          <HStack gap="2">
            <History size={16} color="#0F766E" />
            <Heading as="h2" size="md">
              転送履歴 (SQLite スナップショット)
            </Heading>
          </HStack>
          {loadingHistory && <Spinner size="xs" color="#0F766E" />}
        </HStack>

        <Box overflowX="auto" w="full" maxW="100%">
          <Table.Root size="sm" minW="680px">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>日時</Table.ColumnHeader>
                <Table.ColumnHeader>種別</Table.ColumnHeader>
                <Table.ColumnHeader>ゾーン</Table.ColumnHeader>
                <Table.ColumnHeader>接続先</Table.ColumnHeader>
                <Table.ColumnHeader>シリアル</Table.ColumnHeader>
                <Table.ColumnHeader>結果</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {history.map((item) => (
                <Table.Row key={item.id} _hover={{ bg: '#F8FAFC' }}>
                  <Table.Cell fontSize="xs" color="#64748B" className="mono">
                    {new Date(item.created_at).toLocaleString('ja-JP')}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      size="xs"
                      className="mono"
                      colorPalette={item.transfer_type === 'IXFR' ? 'blue' : 'teal'}
                    >
                      {item.transfer_type}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                    {item.zone_name}
                  </Table.Cell>
                  <Table.Cell className="mono" fontSize="xs" color="#475569">
                    {item.target_host}:{item.target_port}
                    {item.tsig_key_name && (
                      <Badge size="xs" ml="1.5" colorPalette="green">
                        TSIG
                      </Badge>
                    )}
                  </Table.Cell>
                  <Table.Cell className="mono" fontSize="xs">
                    {item.transfer_type === 'IXFR'
                      ? `${item.client_serial ?? '?'} → ${item.server_serial ?? '?'}`
                      : item.server_serial ?? '—'}
                  </Table.Cell>
                  <Table.Cell fontSize="xs">
                    {item.status === 'error' ? (
                      <Badge size="xs" colorPalette="red">
                        Error
                      </Badge>
                    ) : item.status === 'up_to_date' ? (
                      <Badge size="xs" colorPalette="green">
                        Up-to-date
                      </Badge>
                    ) : item.transfer_type === 'IXFR' && !item.fallback_to_axfr ? (
                      <HStack gap="1">
                        <Badge size="xs" colorPalette="green">
                          +{item.added_count}
                        </Badge>
                        <Badge size="xs" colorPalette="red">
                          -{item.removed_count}
                        </Badge>
                      </HStack>
                    ) : (
                      <Badge size="xs" colorPalette="teal">
                        {item.record_count} recs
                        {item.fallback_to_axfr ? ' (AXFR fallback)' : ''}
                      </Badge>
                    )}
                  </Table.Cell>
                  <Table.Cell textAlign="right">
                    <HStack justify="flex-end" gap="1">
                      <Button
                        size="xs"
                        variant="ghost"
                        color="#0F766E"
                        onClick={() => handleInspectHistory(item.id)}
                      >
                        表示
                      </Button>
                      {canWrite && (
                        <Button
                          size="xs"
                          variant="ghost"
                          colorPalette="red"
                          onClick={() => handleDeleteHistory(item.id)}
                        >
                          <Trash2 size={13} />
                        </Button>
                      )}
                    </HStack>
                  </Table.Cell>
                </Table.Row>
              ))}
              {history.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={7} textAlign="center" py="6" color="#64748B">
                    転送履歴はまだありません。上のフォームから AXFR / IXFR を実行してください。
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
