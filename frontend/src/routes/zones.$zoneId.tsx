import { useCallback, useEffect, useState } from 'react';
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
  Textarea,
  VStack,
} from '@chakra-ui/react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Bell,
  Copy,
  Download,
  Edit3,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  Cryptokey,
  RRSet,
  TsigKey,
  Zone,
  ZoneBindImportResponse,
  ZoneMetadata,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { RecordEditorModal } from '../components/RecordEditorModal';
import { ZoneFileImportModal } from '../components/ZoneFileImportModal';

export const Route = createFileRoute('/zones/$zoneId')({
  component: ZoneDetailPage,
});

function ZoneDetailPage() {
  const { zoneId } = Route.useParams();
  const { selectedServerId, session } = useAuth();
  const navigate = useNavigate();

  const [zone, setZone] = useState<Zone | null>(null);
  const [metadata, setMetadata] = useState<ZoneMetadata[]>([]);
  const [cryptokeys, setCryptokeys] = useState<Cryptokey[]>([]);
  const [tsigKeys, setTsigKeys] = useState<TsigKey[]>([]);
  const [bindExport, setBindExport] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [rrFilter, setRrFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRRSet, setEditingRRSet] = useState<RRSet | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // AXFR / IXFR metadata form states
  const [ixfrEnabled, setIxfrEnabled] = useState(true);
  const [allowAxfrFrom, setAllowAxfrFrom] = useState('');
  const [tsigAllowAxfr, setTsigAllowAxfr] = useState('');
  const [axfrMasterTsig, setAxfrMasterTsig] = useState('');
  const [alsoNotify, setAlsoNotify] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const canWrite = session?.user.role === 'admin' || session?.user.role === 'operator';

  const loadAll = useCallback(async () => {
    if (!selectedServerId) return;
    setLoading(true);
    setError(null);
    try {
      const encZone = encodeURIComponent(zoneId);
      const [z, meta, ckeys, tkeys, exp] = await Promise.all([
        apiFetch<Zone>(`/servers/${selectedServerId}/zones/${encZone}`),
        apiFetch<ZoneMetadata[]>(`/servers/${selectedServerId}/zones/${encZone}/metadata`).catch(
          () => []
        ),
        apiFetch<Cryptokey[]>(`/servers/${selectedServerId}/zones/${encZone}/cryptokeys`).catch(
          () => []
        ),
        apiFetch<TsigKey[]>(`/servers/${selectedServerId}/tsigkeys`).catch(() => []),
        apiFetch<{ zone: string }>(`/servers/${selectedServerId}/zones/${encZone}/export`).catch(
          () => ({ zone: '' })
        ),
      ]);
      setZone(z);
      setMetadata(meta);
      setCryptokeys(ckeys);
      setTsigKeys(tkeys);
      setBindExport(exp.zone);

      const getMeta = (k: string) => meta.find((m) => m.kind === k)?.metadata ?? [];
      setIxfrEnabled(getMeta('IXFR')[0] === '1');
      setAllowAxfrFrom(getMeta('ALLOW-AXFR-FROM').join('\n'));
      setTsigAllowAxfr(getMeta('TSIG-ALLOW-AXFR').join('\n'));
      setAxfrMasterTsig(getMeta('AXFR-MASTER-TSIG')[0] || '');
      setAlsoNotify(getMeta('ALSO-NOTIFY').join('\n'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ゾーン情報の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [selectedServerId, zoneId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveRRSet = async (rrset: RRSet) => {
    await apiFetch(
      `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/rrsets`,
      {
        method: 'PATCH',
        body: JSON.stringify({ rrsets: [rrset] }),
      }
    );
    setNotice(`RRset (${rrset.name} ${rrset.type}) を更新しました。`);
    await loadAll();
  };

  const handleDeleteRRSet = async (rrset: RRSet) => {
    if (!window.confirm(`${rrset.name} (${rrset.type}) を削除しますか？`)) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/rrsets`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            rrsets: [{ name: rrset.name, type: rrset.type, changetype: 'DELETE', records: [] }],
          }),
        }
      );
      setNotice(`RRset (${rrset.name} ${rrset.type}) を削除しました。`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  };

  const handleZoneAction = async (action: 'notify' | 'rectify' | 'axfr-retrieve') => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ result: string }>(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/${action}`,
        { method: 'PUT' }
      );
      setNotice(`${action.toUpperCase()}: ${res.result}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `${action} に失敗しました。`);
    }
  };

  const handleSaveTransferPolicy = async () => {
    setSavingMeta(true);
    setError(null);
    setNotice(null);
    try {
      const encZone = encodeURIComponent(zoneId);
      const parseLines = (v: string) =>
        v
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);

      await Promise.all([
        apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/IXFR`, {
          method: 'PUT',
          body: JSON.stringify({ metadata: [ixfrEnabled ? '1' : '0'] }),
        }),
        apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/ALLOW-AXFR-FROM`, {
          method: 'PUT',
          body: JSON.stringify({ metadata: parseLines(allowAxfrFrom) }),
        }),
        apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/TSIG-ALLOW-AXFR`, {
          method: 'PUT',
          body: JSON.stringify({ metadata: parseLines(tsigAllowAxfr) }),
        }),
        apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/AXFR-MASTER-TSIG`, {
          method: 'PUT',
          body: JSON.stringify({
            metadata: axfrMasterTsig.trim() ? [axfrMasterTsig.trim()] : [],
          }),
        }),
        apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/ALSO-NOTIFY`, {
          method: 'PUT',
          body: JSON.stringify({ metadata: parseLines(alsoNotify) }),
        }),
      ]);
      setNotice('AXFR / IXFR ゾーン転送ポリシー (Metadata) を保存しました。');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'メタデータ保存に失敗しました。');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleAddCryptokey = async () => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/cryptokeys`,
        {
          method: 'POST',
          body: JSON.stringify({
            keytype: 'csk',
            active: true,
            algorithm: 'ECDSAP256SHA256',
          }),
        }
      );
      setNotice('DNSSEC CSK (ECDSAP256SHA256) を追加しました。');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cryptokey の作成に失敗しました。');
    }
  };

  const handleDeleteCryptokey = async (keyId: number) => {
    if (!window.confirm(`Cryptokey #${keyId} を削除しますか？`)) return;
    setError(null);
    try {
      await apiFetch(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/cryptokeys/${keyId}`,
        { method: 'DELETE' }
      );
      setNotice(`Cryptokey #${keyId} を削除しました。`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cryptokey の削除に失敗しました。');
    }
  };

  const downloadBind = () => {
    const blob = new Blob([bindExport], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${zone?.name || zoneId}zone`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !zone) {
    return <Spinner size="lg" color="#0F766E" />;
  }

  const allTypes = Array.from(new Set((zone?.rrsets || []).map((r) => r.type))).sort();
  const filteredRRSets = (zone?.rrsets || []).filter((r) => {
    if (typeFilter !== 'ALL' && r.type !== typeFilter) return false;
    if (rrFilter.trim()) {
      const q = rrFilter.trim().toLowerCase();
      const hitName = r.name.toLowerCase().includes(q);
      const hitVal = r.records.some((rec) => rec.content.toLowerCase().includes(q));
      if (!hitName && !hitVal) return false;
    }
    return true;
  });

  return (
    <VStack align="stretch" gap="6">
      <Flex justify="space-between" align="flex-end" wrap="wrap" gap="3">
        <Box>
          <HStack gap="2" mb="1.5">
            <Link
              to="/zones"
              style={{
                color: '#64748B',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '13px',
              }}
            >
              <ArrowLeft size={14} /> ゾーン一覧
            </Link>
          </HStack>
          <HStack gap="3" wrap="wrap">
            <Heading as="h1" size="xl" className="mono" color="#0F172A">
              {zone?.name || zoneId}
            </Heading>
            {zone && (
              <>
                <Badge colorPalette={zone.kind === 'Master' ? 'teal' : 'orange'}>
                  {zone.kind}
                </Badge>
                <Badge colorPalette={zone.dnssec ? 'green' : 'gray'}>
                  DNSSEC: {zone.dnssec ? 'Signed' : 'Off'}
                </Badge>
              </>
            )}
          </HStack>
          {zone && (
            <Text fontSize="xs" color="#64748B" className="mono" mt="1">
              Serial: {zone.serial} &nbsp;/&nbsp; Notified: {zone.notified_serial} &nbsp;/&nbsp;
              SOA-EDIT-API: {zone.soa_edit_api || 'DEFAULT'}
            </Text>
          )}
        </Box>

        <HStack gap="2" wrap="wrap">
          <Button
            size="sm"
            bg="#0F766E"
            color="white"
            _hover={{ bg: '#115E59' }}
            onClick={() => navigate({ to: '/transfers', search: { zone: zone?.name || zoneId } })}
          >
            <ArrowLeftRight size={14} /> AXFR / IXFR テスト
          </Button>
          {canWrite && (
            <>
              <Button size="sm" variant="outline" onClick={() => handleZoneAction('notify')}>
                <Bell size={14} /> NOTIFY
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleZoneAction('rectify')}>
                <Wrench size={14} /> Rectify
              </Button>
              {zone?.kind === 'Slave' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleZoneAction('axfr-retrieve')}
                >
                  <Download size={14} /> AXFR Retrieve
                </Button>
              )}
            </>
          )}
          <Button size="sm" variant="ghost" onClick={loadAll} loading={loading}>
            <RefreshCw size={14} />
          </Button>
        </HStack>
      </Flex>

      {error && (
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Title>{error}</Alert.Title>
        </Alert.Root>
      )}
      {notice && (
        <Alert.Root status="success">
          <Alert.Indicator />
          <Alert.Title>{notice}</Alert.Title>
        </Alert.Root>
      )}

      {/* Flat underline tabs directly on the canvas */}
      <Tabs.Root defaultValue="records" variant="line">
        <Tabs.List borderBottom="1px solid #E2E8F0">
          <Tabs.Trigger value="records">レコード ({zone?.rrsets.length || 0})</Tabs.Trigger>
          <Tabs.Trigger value="transfer-policy">AXFR / IXFR 転送ポリシー</Tabs.Trigger>
          <Tabs.Trigger value="dnssec">DNSSEC ({cryptokeys.length})</Tabs.Trigger>
          <Tabs.Trigger value="export">BIND エクスポート</Tabs.Trigger>
        </Tabs.List>

        <Box pt="5">
          {/* Tab 1: RRsets */}
          <Tabs.Content value="records">
            <Flex justify="space-between" align="center" mb="4" wrap="wrap" gap="3">
              <HStack gap="2">
                <Input
                  id="rr-filter-input"
                  size="sm"
                  w="260px"
                  placeholder="レコード名・値で検索..."
                  value={rrFilter}
                  onChange={(e) => setRrFilter(e.target.value)}
                />
                <Box w="130px">
                  <select
                    className="select-native mono"
                    style={{ height: '32px', fontSize: '13px' }}
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                  >
                    <option value="ALL">ALL Types</option>
                    {allTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </Box>
              </HStack>

              {canWrite && (
                <HStack gap="2">
                  <Button
                    id="zone-import-bind-btn"
                    size="sm"
                    variant="outline"
                    onClick={() => setImportOpen(true)}
                  >
                    <Upload size={14} /> ゾーンファイル取込
                  </Button>
                  <Button
                    id="add-rrset-btn"
                    size="sm"
                    bg="#0F766E"
                    color="white"
                    _hover={{ bg: '#115E59' }}
                    onClick={() => {
                      setEditingRRSet(null);
                      setEditorOpen(true);
                    }}
                  >
                    <Plus size={15} /> レコード追加
                  </Button>
                </HStack>
              )}
            </Flex>

            <Box overflowX="auto">
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>名前 (FQDN)</Table.ColumnHeader>
                    <Table.ColumnHeader>タイプ</Table.ColumnHeader>
                    <Table.ColumnHeader>TTL</Table.ColumnHeader>
                    <Table.ColumnHeader>値 (RDATA)</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {filteredRRSets.map((rr) => (
                    <Table.Row key={`${rr.name}-${rr.type}`} _hover={{ bg: '#F8FAFC' }}>
                      <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                        {rr.name}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge
                          size="xs"
                          className="mono"
                          colorPalette={rr.type === 'SOA' || rr.type === 'NS' ? 'teal' : 'blue'}
                        >
                          {rr.type}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell className="mono" fontSize="xs" color="#64748B">
                        {rr.ttl ?? '—'}
                      </Table.Cell>
                      <Table.Cell>
                        <VStack align="start" gap="1">
                          {rr.records.map((rec, i) => (
                            <HStack key={i} gap="2">
                              <Text
                                className="mono"
                                fontSize="xs"
                                color={rec.disabled ? '#94A3B8' : '#0F172A'}
                                textDecoration={rec.disabled ? 'line-through' : 'none'}
                                wordBreak="break-all"
                              >
                                {rec.content}
                              </Text>
                              {rec.disabled && (
                                <Badge size="xs" colorPalette="orange">
                                  disabled
                                </Badge>
                              )}
                            </HStack>
                          ))}
                          {rr.comments && rr.comments.length > 0 && (
                            <Text fontSize="11px" color="#64748B">
                              Note: {rr.comments[0].content}
                            </Text>
                          )}
                        </VStack>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        {canWrite && (
                          <HStack justify="flex-end" gap="1">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setEditingRRSet(rr);
                                setEditorOpen(true);
                              }}
                            >
                              <Edit3 size={13} />
                            </Button>
                            {rr.type !== 'SOA' && (
                              <Button
                                size="xs"
                                variant="ghost"
                                colorPalette="red"
                                onClick={() => handleDeleteRRSet(rr)}
                              >
                                <Trash2 size={13} />
                              </Button>
                            )}
                          </HStack>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Box>
          </Tabs.Content>

          {/* Tab 2: AXFR / IXFR Transfer Policy Metadata */}
          <Tabs.Content value="transfer-policy">
            <VStack align="stretch" gap="5" maxW="680px">
              <Text fontSize="sm" color="#475569">
                PowerDNS ゾーンメタデータを用いて、このゾーンに対する AXFR / IXFR 許可 CIDR・IXFR 有効化・TSIG 認証鍵・NOTIFY 送信先を設定します。
              </Text>

              <HStack py="3.5" borderTop="1px solid #E2E8F0" borderBottom="1px solid #E2E8F0" justify="space-between">
                <Box>
                  <Text fontWeight="600" fontSize="sm">
                    IXFR (増分ゾーン転送) を有効化
                  </Text>
                  <Text fontSize="xs" color="#64748B">
                    PowerDNS メタデータ <code className="mono">IXFR=1</code> を設定します
                  </Text>
                </Box>
                <Button
                  size="sm"
                  bg={ixfrEnabled ? '#0F766E' : '#E2E8F0'}
                  color={ixfrEnabled ? 'white' : '#334155'}
                  onClick={() => setIxfrEnabled((v) => !v)}
                  disabled={!canWrite}
                >
                  {ixfrEnabled ? 'IXFR 有効 (1)' : 'IXFR 無効 (0)'}
                </Button>
              </HStack>

              <Box>
                <Text fontSize="sm" fontWeight="600" mb="1">
                  ALLOW-AXFR-FROM (許可サブネット CIDR / 1行1件)
                </Text>
                <Textarea
                  className="mono"
                  rows={3}
                  placeholder={'127.0.0.1/32\n10.0.0.0/8\nAUTO-NS'}
                  value={allowAxfrFrom}
                  onChange={(e) => setAllowAxfrFrom(e.target.value)}
                  disabled={!canWrite}
                />
              </Box>

              <Box>
                <Text fontSize="sm" fontWeight="600" mb="1">
                  TSIG-ALLOW-AXFR (AXFR/IXFR を許可する TSIG 鍵名 / 1行1件)
                </Text>
                <Textarea
                  className="mono"
                  rows={2}
                  placeholder="transfer-key."
                  value={tsigAllowAxfr}
                  onChange={(e) => setTsigAllowAxfr(e.target.value)}
                  disabled={!canWrite}
                />
                {tsigKeys.length > 0 && (
                  <HStack gap="1.5" mt="1.5" wrap="wrap">
                    <Text fontSize="xs" color="#64748B">
                      登録済み鍵を追加:
                    </Text>
                    {tsigKeys.map((k) => (
                      <Button
                        key={k.name}
                        size="2xs"
                        variant="outline"
                        className="mono"
                        onClick={() => {
                          const lines = tsigAllowAxfr
                            .split('\n')
                            .map((s) => s.trim())
                            .filter(Boolean);
                          if (!lines.includes(k.name)) {
                            setTsigAllowAxfr([...lines, k.name].join('\n'));
                          }
                        }}
                      >
                        + {k.name}
                      </Button>
                    ))}
                  </HStack>
                )}
              </Box>

              <Box>
                <Text fontSize="sm" fontWeight="600" mb="1">
                  AXFR-MASTER-TSIG (Slave 受信時に使用する TSIG 鍵名)
                </Text>
                <Input
                  className="mono"
                  placeholder="primary-sync-key."
                  value={axfrMasterTsig}
                  onChange={(e) => setAxfrMasterTsig(e.target.value)}
                  disabled={!canWrite}
                />
              </Box>

              <Box>
                <Text fontSize="sm" fontWeight="600" mb="1">
                  ALSO-NOTIFY (追加 NOTIFY 通知先 IP:Port / 1行1件)
                </Text>
                <Textarea
                  className="mono"
                  rows={2}
                  placeholder="192.0.2.11:53"
                  value={alsoNotify}
                  onChange={(e) => setAlsoNotify(e.target.value)}
                  disabled={!canWrite}
                />
              </Box>

              {canWrite && (
                <Box>
                  <Button
                    id="save-transfer-policy-btn"
                    bg="#0F766E"
                    color="white"
                    _hover={{ bg: '#115E59' }}
                    loading={savingMeta}
                    onClick={handleSaveTransferPolicy}
                  >
                    <Save size={15} /> 転送ポリシーを保存
                  </Button>
                </Box>
              )}

              {metadata.length > 0 && (
                <Box pt="4" borderTop="1px solid #E2E8F0">
                  <Text fontSize="xs" fontWeight="600" color="#64748B" mb="2">
                    現在の全メタデータ
                  </Text>
                  <VStack align="stretch" gap="1.5">
                    {metadata.map((m) => (
                      <HStack key={m.kind} fontSize="xs" className="mono">
                        <Badge size="xs">{m.kind}</Badge>
                        <Text color="#334155">{m.metadata.join(', ') || '(empty)'}</Text>
                      </HStack>
                    ))}
                  </VStack>
                </Box>
              )}
            </VStack>
          </Tabs.Content>

          {/* Tab 3: DNSSEC Cryptokeys (flat table instead of cards) */}
          <Tabs.Content value="dnssec">
            <Flex justify="space-between" align="center" mb="4">
              <Text fontSize="sm" color="#475569">
                ゾーンの DNSSEC 署名鍵 (CSK / KSK / ZSK) と親ゾーン登録用 DS レコード
              </Text>
              {canWrite && (
                <Button size="sm" bg="#0F766E" color="white" onClick={handleAddCryptokey}>
                  <Shield size={14} /> CSK 鍵を生成
                </Button>
              )}
            </Flex>
            {cryptokeys.length === 0 ? (
              <Text fontSize="sm" color="#64748B" py="4">
                DNSSEC Cryptokey は設定されていません。
              </Text>
            ) : (
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>ID / 種別</Table.ColumnHeader>
                    <Table.ColumnHeader>状態</Table.ColumnHeader>
                    <Table.ColumnHeader>アルゴリズム</Table.ColumnHeader>
                    <Table.ColumnHeader>DS レコード</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {cryptokeys.map((ck) => (
                    <Table.Row key={ck.id}>
                      <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                        #{ck.id} {(ck.keytype || 'key').toUpperCase()}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge size="xs" colorPalette={ck.active ? 'green' : 'gray'}>
                          {ck.active ? 'Active' : 'Inactive'}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell className="mono" fontSize="xs">
                        {ck.algorithm} ({ck.bits}b)
                      </Table.Cell>
                      <Table.Cell className="mono" fontSize="xs" wordBreak="break-all">
                        {ck.ds.join('\n') || '—'}
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        {canWrite && (
                          <Button
                            size="xs"
                            variant="ghost"
                            colorPalette="red"
                            onClick={() => handleDeleteCryptokey(ck.id)}
                          >
                            <Trash2 size={13} />
                          </Button>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            )}
          </Tabs.Content>

          {/* Tab 4: BIND Export */}
          <Tabs.Content value="export">
            <HStack justify="space-between" mb="3">
              <Text fontSize="sm" color="#475569">
                PowerDNS API による BIND ゾーンファイル形式エクスポート
              </Text>
              <HStack gap="2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => navigator.clipboard.writeText(bindExport)}
                >
                  <Copy size={13} /> コピー
                </Button>
                <Button size="xs" bg="#0F766E" color="white" onClick={downloadBind}>
                  <Download size={13} /> .zone ダウンロード
                </Button>
              </HStack>
            </HStack>
            <Separator borderColor="#E2E8F0" mb="3" />
            <Textarea
              readOnly
              className="mono"
              fontSize="xs"
              rows={16}
              bg="#F8FAFC"
              value={bindExport}
            />
          </Tabs.Content>
        </Box>
      </Tabs.Root>

      <RecordEditorModal
        open={editorOpen}
        zoneName={zone?.name || zoneId}
        initialRRSet={editingRRSet}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveRRSet}
      />

      {selectedServerId && (
        <ZoneFileImportModal
          open={importOpen}
          serverId={selectedServerId}
          existingZoneName={zone?.name || zoneId}
          onClose={() => setImportOpen(false)}
          onImported={async (res: ZoneBindImportResponse) => {
            setNotice(
              `${res.zone.name} にゾーンファイルを取り込みました (${res.imported_rrsets} RRsets / ${res.imported_records} records)。`
            );
            await loadAll();
          }}
        />
      )}
    </VStack>
  );
}
