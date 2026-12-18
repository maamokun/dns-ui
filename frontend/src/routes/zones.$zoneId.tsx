import { useEffect, useState } from 'react';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import useSWR from 'swr';
import {
  Alert,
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
  Info,
  Layers,
  Plus,
  Save,
  Shield,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  Cryptokey,
  RRSet,
  TransferPolicyApplyResult,
  TransferPolicyGroupDto,
  TsigKey,
  Zone,
  ZoneBindImportResponse,
  ZoneMetadata,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { orFallback, toastOnError } from '../api/swr';
import { RefreshButton } from '../components/RefreshButton';
import { RecordEditorModal } from '../components/RecordEditorModal';
import { ZoneFileImportModal } from '../components/ZoneFileImportModal';

export const Route = createFileRoute('/zones/$zoneId')({
  component: ZoneDetailPage,
});

function ZoneDetailPage() {
  const { zoneId } = Route.useParams();
  const { selectedServerId, session } = useAuth();
  const navigate = useNavigate();

  const base = selectedServerId
    ? `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}`
    : null;
  const zoneQ = useSWR<Zone>(base, toastOnError('ゾーン情報の取得に失敗しました。', 'load-zone'));
  const metaQ = useSWR<ZoneMetadata[]>(base && `${base}/metadata`);
  const cryptokeysQ = useSWR(base && `${base}/cryptokeys`, orFallback<Cryptokey[]>([]));
  const tsigKeysQ = useSWR(
    selectedServerId ? `/servers/${selectedServerId}/tsigkeys` : null,
    orFallback<TsigKey[]>([])
  );
  const groupsQ = useSWR(
    selectedServerId ? `/servers/${selectedServerId}/transfer-policy-groups` : null,
    orFallback<TransferPolicyGroupDto[]>([])
  );
  const exportQ = useSWR(base && `${base}/export`, orFallback({ zone: '' }));
  const queries = [zoneQ, metaQ, cryptokeysQ, tsigKeysQ, groupsQ, exportQ];

  const zone = zoneQ.data ?? null;
  const metadata = metaQ.data ?? [];
  const metadataError = metaQ.error
    ? metaQ.error instanceof ApiError
      ? metaQ.error.message
      : 'メタデータの取得に失敗しました。'
    : null;
  const cryptokeys = cryptokeysQ.data ?? [];
  const tsigKeys = tsigKeysQ.data ?? [];
  const policyGroups = groupsQ.data ?? [];
  const bindExport = exportQ.data?.zone ?? '';
  const refreshing = queries.some((q) => q.isValidating);
  const loadAll = () => Promise.all(queries.map((q) => q.mutate()));

  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [applyingGroup, setApplyingGroup] = useState(false);
  const [rrFilter, setRrFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [rrPage, setRrPage] = useState(1);
  const [rrPageSize, setRrPageSize] = useState(50);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRRSet, setEditingRRSet] = useState<RRSet | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // PowerDNS v5.1.x Transfer Policy states
  // Primary/Master outbound settings
  const [allowAxfrFrom, setAllowAxfrFrom] = useState('');
  const [masterTsigKeys, setMasterTsigKeys] = useState<string[]>([]);
  const [alsoNotify, setAlsoNotify] = useState('');
  // Secondary/Slave incoming settings
  const [ixfrEnabled, setIxfrEnabled] = useState(false);
  const [slaveTsigKey, setSlaveTsigKey] = useState('');
  const [axfrSource, setAxfrSource] = useState('');

  const [savingMeta, setSavingMeta] = useState(false);

  const canWrite = session?.user.role === 'admin' || session?.user.role === 'operator';
  const isSecondary = zone?.kind === 'Slave' || zone?.kind === 'Consumer';

  // Seed the transfer policy form whenever the fetched zone or metadata changes.
  useEffect(() => {
    const z = zoneQ.data;
    if (!z) return;
    const getMeta = (k: string) => (metaQ.data ?? []).find((m) => m.kind === k)?.metadata ?? [];

    // Primary/Master outbound transfer settings
    setAllowAxfrFrom(getMeta('ALLOW-AXFR-FROM').join('\n'));
    const tsigAllow =
      z.master_tsig_key_ids && z.master_tsig_key_ids.length > 0
        ? z.master_tsig_key_ids
        : getMeta('TSIG-ALLOW-AXFR');
    setMasterTsigKeys(Array.from(new Set(tsigAllow.map((s) => s.trim()).filter(Boolean))));
    setAlsoNotify(getMeta('ALSO-NOTIFY').join('\n'));

    // Secondary/Slave incoming transfer settings
    setIxfrEnabled(getMeta('IXFR')[0] === '1');
    const slaveTsig =
      z.slave_tsig_key_ids && z.slave_tsig_key_ids.length > 0
        ? z.slave_tsig_key_ids[0]
        : getMeta('AXFR-MASTER-TSIG')[0] || '';
    setSlaveTsigKey(slaveTsig);
    setAxfrSource(getMeta('AXFR-SOURCE')[0] || '');
  }, [zoneQ.data, metaQ.data]);

  const handleApplyPolicyGroup = async () => {
    if (!selectedServerId || !selectedGroupId || !zone) return;
    setApplyingGroup(true);
    try {
      const res = await apiFetch<TransferPolicyApplyResult>(
        `/servers/${selectedServerId}/transfer-policy-groups/${selectedGroupId}/apply`,
        {
          method: 'POST',
          body: JSON.stringify({
            zone_ids: [zone.id || zone.name],
            add_to_group: true,
          }),
        }
      );
      if (res.failed > 0) {
        const firstErr = res.results.find((r) => !r.ok)?.error || '適用に失敗しました。';
        toast.error(`グループ "${res.group_name}" の適用に失敗しました: ${firstErr}`);
      } else {
        toast.success(`グループ "${res.group_name}" に所属させ、転送ポリシーを反映しました。`);
        setSelectedGroupId('');
      }
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'グループの適用に失敗しました。');
    } finally {
      setApplyingGroup(false);
    }
  };

  const handleLeavePolicyGroup = async (group: TransferPolicyGroupDto) => {
    if (!selectedServerId || !zone) return;
    try {
      await apiFetch(
        `/servers/${selectedServerId}/transfer-policy-groups/${group.id}/zones/${encodeURIComponent(zone.id || zone.name)}`,
        { method: 'DELETE' }
      );
      toast.success(`グループ "${group.name}" からの所属を解除しました（現在のゾーン設定は維持されます）。`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'グループ所属の解除に失敗しました。');
    }
  };

  const handleSaveRRSet = async (rrset: RRSet) => {
    await apiFetch(
      `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/rrsets`,
      {
        method: 'PATCH',
        body: JSON.stringify({ rrsets: [rrset] }),
      }
    );
    toast.success(`RRset (${rrset.name} ${rrset.type}) を更新しました。`);
    await loadAll();
  };

  const handleDeleteRRSet = async (rrset: RRSet) => {
    if (!window.confirm(`${rrset.name} (${rrset.type}) を削除しますか？`)) return;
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
      toast.success(`RRset (${rrset.name} ${rrset.type}) を削除しました。`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '削除に失敗しました。');
    }
  };

  const handleZoneAction = async (action: 'notify' | 'rectify' | 'axfr-retrieve') => {
    try {
      const res = await apiFetch<{ result: string }>(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/${action}`,
        { method: 'PUT' }
      );
      toast.success(`${action.toUpperCase()}: ${res.result}`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : `${action} に失敗しました。`);
    }
  };

  /**
   * PowerDNS v5.1.x compliant transfer policy update:
   * - Writable metadata (`ALLOW-AXFR-FROM`, `ALSO-NOTIFY`, `IXFR`, `AXFR-SOURCE`) uses PUT (or DELETE when empty).
   * - TSIG bindings (`master_tsig_key_ids` / `slave_tsig_key_ids`) use `PUT /zones/{zone_id}`
   *   because `AXFR-MASTER-TSIG` is read-only on `/metadata/{kind}`.
   */
  const handleSaveTransferPolicy = async () => {
    setSavingMeta(true);
    try {
      const encZone = encodeURIComponent(zoneId);
      const parseLines = (v: string) =>
        v
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);

      if (isSecondary) {
        const slaveKeyList = slaveTsigKey.trim() ? [slaveTsigKey.trim()] : [];
        const srcList = axfrSource.trim() ? [axfrSource.trim()] : [];
        await Promise.all([
          apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/IXFR`, {
            method: 'PUT',
            body: JSON.stringify({ metadata: ixfrEnabled ? ['1'] : [] }),
          }),
          apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/AXFR-SOURCE`, {
            method: 'PUT',
            body: JSON.stringify({ metadata: srcList }),
          }),
          apiFetch(`/servers/${selectedServerId}/zones/${encZone}`, {
            method: 'PUT',
            body: JSON.stringify({ slave_tsig_key_ids: slaveKeyList }),
          }),
        ]);
      } else {
        await Promise.all([
          apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/ALLOW-AXFR-FROM`, {
            method: 'PUT',
            body: JSON.stringify({ metadata: parseLines(allowAxfrFrom) }),
          }),
          apiFetch(`/servers/${selectedServerId}/zones/${encZone}/metadata/ALSO-NOTIFY`, {
            method: 'PUT',
            body: JSON.stringify({ metadata: parseLines(alsoNotify) }),
          }),
          apiFetch(`/servers/${selectedServerId}/zones/${encZone}`, {
            method: 'PUT',
            body: JSON.stringify({ master_tsig_key_ids: masterTsigKeys }),
          }),
        ]);
      }

      toast.success('PowerDNS v5.1.x ゾーン転送ポリシーを保存しました。');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '転送ポリシーの保存に失敗しました。');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleAddCryptokey = async () => {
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
      toast.success('DNSSEC CSK (ECDSAP256SHA256) を追加しました。');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Cryptokey の作成に失敗しました。');
    }
  };

  const handleDeleteCryptokey = async (keyId: number) => {
    if (!window.confirm(`Cryptokey #${keyId} を削除しますか？`)) return;
    try {
      await apiFetch(
        `/servers/${selectedServerId}/zones/${encodeURIComponent(zoneId)}/cryptokeys/${keyId}`,
        { method: 'DELETE' }
      );
      toast.success(`Cryptokey #${keyId} を削除しました。`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Cryptokey の削除に失敗しました。');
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

  if (!zone && zoneQ.isLoading) {
    return <Spinner size="lg" color="app.accent" />;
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
  const totalRrPages = Math.max(1, Math.ceil(filteredRRSets.length / rrPageSize));
  const safeRrPage = Math.min(rrPage, totalRrPages);
  const pagedRRSets = filteredRRSets.slice(
    (safeRrPage - 1) * rrPageSize,
    safeRrPage * rrPageSize
  );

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
          <HStack gap="2" mb="1.5">
            <Link
              to="/zones"
              style={{
                color: 'var(--chakra-colors-app-fg-subtle)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '13px',
              }}
            >
              <ArrowLeft size={14} /> ゾーン一覧
            </Link>
          </HStack>
          <HStack gap="2.5" wrap="wrap">
            <Heading as="h1" size={{ base: 'lg', md: 'xl' }} className="mono" color="app.fg" wordBreak="break-all">
              {zone?.name || zoneId}
            </Heading>
            {zone && (
              <>
                <Badge colorPalette={isSecondary ? 'orange' : zone.kind === 'Master' || zone.kind === 'Producer' ? 'teal' : 'gray'}>
                  {zone.kind}
                </Badge>
                <Badge colorPalette={zone.dnssec ? 'green' : 'gray'}>
                  DNSSEC: {zone.dnssec ? 'Signed' : 'Off'}
                </Badge>
              </>
            )}
          </HStack>
          {zone && (
            <Text fontSize="xs" color="app.fg.subtle" className="mono" mt="1" wordBreak="break-word">
              Serial: {zone.serial} / Notified: {zone.notified_serial} / SOA-EDIT-API:{' '}
              {zone.soa_edit_api || 'DEFAULT'}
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
              {!isSecondary && (
                <Button size="sm" variant="outline" onClick={() => handleZoneAction('notify')}>
                  <Bell size={14} /> NOTIFY
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => handleZoneAction('rectify')}>
                <Wrench size={14} /> Rectify
              </Button>
              {isSecondary && (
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
          <RefreshButton onClick={() => void loadAll()} loading={refreshing} />
        </HStack>
      </Flex>

      {/* Responsive horizontally-scrollable underline tabs */}
      <Tabs.Root defaultValue="records" variant="line" w="full" minW="0">
        <Tabs.List
          borderBottom="1px solid {colors.app.border}"
          overflowX="auto"
          overflowY="hidden"
          whiteSpace="nowrap"
          flexWrap="nowrap"
          w="full"
          maxW="100%"
        >
          <Tabs.Trigger value="records" flexShrink={0}>
            レコード ({zone?.rrsets.length || 0})
          </Tabs.Trigger>
          <Tabs.Trigger value="transfer-policy" flexShrink={0}>
            ゾーン転送ポリシー
          </Tabs.Trigger>
          <Tabs.Trigger value="dnssec" flexShrink={0}>
            DNSSEC ({cryptokeys.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="export" flexShrink={0}>
            BIND エクスポート
          </Tabs.Trigger>
        </Tabs.List>

        <Box pt="5" w="full" minW="0">
          {/* Tab 1: RRsets */}
          <Tabs.Content value="records">
            {isSecondary && (
              <Alert.Root status="info" size="sm" mb="4">
                <Info size={16} />
                <Alert.Title ml="2">
                  Secondary ({zone?.kind}) ゾーンです。レコードはプライマリ ({zone?.masters.join(', ') || '未指定'}) から AXFR / IXFR で同期されます。
                </Alert.Title>
              </Alert.Root>
            )}

            <Flex
              justify="space-between"
              align={{ base: 'stretch', sm: 'center' }}
              direction={{ base: 'column', sm: 'row' }}
              mb="4"
              gap="3"
            >
              <HStack gap="2" flexWrap="wrap">
                <Input
                  id="rr-filter-input"
                  size="sm"
                  w={{ base: 'full', sm: '240px' }}
                  placeholder="例: www や 192.0.2.10 で絞り込み"
                  value={rrFilter}
                  onChange={(e) => {
                    setRrFilter(e.target.value);
                    setRrPage(1);
                  }}
                />
                <Box w={{ base: 'full', sm: '130px' }}>
                  <select
                    className="select-native mono"
                    style={{ height: '32px', fontSize: '13px' }}
                    value={typeFilter}
                    onChange={(e) => {
                      setTypeFilter(e.target.value);
                      setRrPage(1);
                    }}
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

              {canWrite && !isSecondary && (
                <HStack gap="2" flexWrap="wrap">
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

            <Box overflowX="auto" w="full" maxW="100%">
              <Table.Root size="sm" minW="620px">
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
                  {pagedRRSets.map((rr) => (
                    <Table.Row key={`${rr.name}-${rr.type}`} _hover={{ bg: 'app.bg.subtle' }}>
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
                      <Table.Cell className="mono" fontSize="xs" color="app.fg.subtle">
                        {rr.ttl ?? '—'}
                      </Table.Cell>
                      <Table.Cell>
                        <VStack align="start" gap="1">
                          {rr.records.map((rec, i) => (
                            <HStack key={i} gap="2">
                              <Text
                                className="mono"
                                fontSize="xs"
                                color={rec.disabled ? 'app.fg.faint' : 'app.fg'}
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
                            <Text fontSize="11px" color="app.fg.subtle">
                              Note: {rr.comments[0].content}
                            </Text>
                          )}
                        </VStack>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        {canWrite && !isSecondary && (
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

            {filteredRRSets.length > 25 && (
              <Flex
                mt="3"
                pt="3"
                borderTop="1px solid {colors.app.border}"
                justify="space-between"
                align="center"
                wrap="wrap"
                gap="2"
              >
                <Text fontSize="xs" color="app.fg.subtle" className="mono">
                  {(safeRrPage - 1) * rrPageSize + 1}–
                  {Math.min(safeRrPage * rrPageSize, filteredRRSets.length)} /{' '}
                  {filteredRRSets.length} RRsets
                </Text>
                <HStack gap="2" wrap="wrap">
                  <Box w="96px">
                    <select
                      className="select-native mono"
                      style={{ height: '28px', fontSize: '12px', padding: '0 8px' }}
                      value={rrPageSize}
                      onChange={(e) => {
                        setRrPageSize(Number(e.target.value));
                        setRrPage(1);
                      }}
                    >
                      <option value={25}>25 件</option>
                      <option value={50}>50 件</option>
                      <option value={100}>100 件</option>
                    </select>
                  </Box>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={safeRrPage <= 1}
                    onClick={() => setRrPage((p) => Math.max(1, p - 1))}
                  >
                    前へ
                  </Button>
                  <Text fontSize="xs" color="app.fg.secondary" className="mono">
                    {safeRrPage} / {totalRrPages}
                  </Text>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={safeRrPage >= totalRrPages}
                    onClick={() => setRrPage((p) => Math.min(totalRrPages, p + 1))}
                  >
                    次へ
                  </Button>
                </HStack>
              </Flex>
            )}
          </Tabs.Content>

          {/* Tab 2: PowerDNS v5.1.x Transfer Policy (full-width responsive layout) */}
          <Tabs.Content value="transfer-policy" w="full">
            <VStack align="stretch" gap="5" w="full">
              {metadataError && (
                <Alert.Root status="warning" size="sm">
                  <Alert.Indicator />
                  <Alert.Title>メタデータ取得警告: {metadataError}</Alert.Title>
                </Alert.Root>
              )}

              {/* Transfer Policy Group Linkage Bar */}
              {(() => {
                const currentZoneKey = (zone?.id || zoneId).toLowerCase();
                const expectedRole = isSecondary ? 'secondary' : 'primary';
                const memberGroups = policyGroups.filter((g) =>
                  g.zone_ids.some((z) => z.toLowerCase() === currentZoneKey)
                );
                const compatibleGroups = policyGroups.filter((g) => g.zone_role === expectedRole);
                return (
                  <Box
                    py="3"
                    px="4"
                    bg="app.bg.subtle"
                    border="1px solid {colors.app.border}"
                    borderRadius="6px"
                    w="full"
                    minW="0"
                  >
                    <Flex
                      justify="space-between"
                      align={{ base: 'flex-start', md: 'center' }}
                      direction={{ base: 'column', md: 'row' }}
                      gap="2.5"
                    >
                      <VStack align="start" gap="1.5" minW="0">
                        <HStack gap="2" wrap="wrap">
                          <Layers size={14} color="var(--chakra-colors-app-accent)" />
                          <Text fontSize="xs" fontWeight="700" color="app.fg">
                            転送ポリシーグループ
                          </Text>
                          {memberGroups.length === 0 ? (
                            <Badge size="xs" colorPalette="gray">
                              未所属
                            </Badge>
                          ) : (
                            memberGroups.map((g) => (
                              <HStack
                                key={g.id}
                                gap="1"
                                px="2"
                                py="0.5"
                                bg="app.bg.accent"
                                color="app.accent"
                                borderRadius="4px"
                                fontSize="xs"
                                fontWeight="600"
                              >
                                <Text>{g.name}</Text>
                                {canWrite && (
                                  <button
                                    type="button"
                                    onClick={() => void handleLeavePolicyGroup(g)}
                                    title="グループから外す"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      cursor: 'pointer',
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      color: 'var(--chakra-colors-app-accent)',
                                    }}
                                  >
                                    <X size={12} />
                                  </button>
                                )}
                              </HStack>
                            ))
                          )}
                        </HStack>
                        <Text fontSize="11px" color="app.fg.subtle">
                          グループを使うと複数ゾーンの転送ポリシーを一括更新できます。
                        </Text>
                      </VStack>

                      <HStack gap="2" wrap="wrap" w={{ base: 'full', md: 'auto' }}>
                        {canWrite && compatibleGroups.length > 0 && (
                          <>
                            <Box w={{ base: 'full', sm: '210px' }}>
                              <select
                                id="zone-policy-group-select"
                                className="select-native"
                                style={{ height: '32px', fontSize: '12px' }}
                                value={selectedGroupId}
                                onChange={(e) => setSelectedGroupId(e.target.value)}
                              >
                                <option value="">グループを選択...</option>
                                {compatibleGroups.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name} ({g.zone_ids.length} zones)
                                  </option>
                                ))}
                              </select>
                            </Box>
                            <Button
                              id="zone-apply-policy-group-btn"
                              type="button"
                              size="xs"
                              bg="#0F766E"
                              color="white"
                              _hover={{ bg: '#115E59' }}
                              disabled={!selectedGroupId}
                              loading={applyingGroup}
                              onClick={() => void handleApplyPolicyGroup()}
                            >
                              所属して適用
                            </Button>
                          </>
                        )}
                        <Link
                          to="/zones"
                          search={{ tab: 'groups' }}
                          style={{ fontSize: '12px', color: 'var(--chakra-colors-app-accent)', fontWeight: 600 }}
                        >
                          グループ管理 →
                        </Link>
                      </HStack>
                    </Flex>
                  </Box>
                );
              })()}

              {isSecondary ? (
                <>
                  <Text fontSize="sm" color="app.fg.muted">
                    Secondary ({zone?.kind}) ゾーンがプライマリからゾーン転送 (AXFR / IXFR) を取得する際の設定（PowerDNS v5.1.x API 準拠）です。
                  </Text>

                  <HStack
                    py="3.5"
                    borderTop="1px solid {colors.app.border}"
                    borderBottom="1px solid {colors.app.border}"
                    justify="space-between"
                    wrap="wrap"
                    gap="3"
                    w="full"
                  >
                    <HStack gap="3">
                      <input
                        id="ixfr-enabled-checkbox"
                        type="checkbox"
                        checked={ixfrEnabled}
                        disabled={!canWrite}
                        onChange={(e) => setIxfrEnabled(e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: 'var(--chakra-colors-app-accent)' }}
                      />
                      <label htmlFor="ixfr-enabled-checkbox" style={{ cursor: 'pointer' }}>
                        <Text fontWeight="600" fontSize="sm" color="app.fg">
                          IXFR（増分ゾーン転送）での取得を有効化
                        </Text>
                        <Text fontSize="xs" color="app.fg.subtle">
                          オンで <code className="mono">IXFR=1</code> を設定、オフでメタデータを削除します
                        </Text>
                      </label>
                    </HStack>
                    <Badge size="xs" colorPalette={ixfrEnabled ? 'teal' : 'gray'}>
                      {ixfrEnabled ? '有効 (IXFR=1)' : '無効 (AXFR のみ)'}
                    </Badge>
                  </HStack>

                  <Grid templateColumns={{ base: '1fr', lg: 'repeat(2, 1fr)' }} gap="5" w="full">
                    <Flex direction="column">
                      <Flex justify="space-between" align="center" mb="1" wrap="wrap" gap="1">
                        <Text fontSize="sm" fontWeight="600">
                          AXFR-MASTER-TSIG (プライマリからの受信時に使用する TSIG 鍵)
                        </Text>
                        <Link
                          to="/tsig"
                          style={{ fontSize: '12px', color: 'var(--chakra-colors-app-accent)', fontWeight: 500 }}
                        >
                          TSIG 鍵管理 →
                        </Link>
                      </Flex>
                      <Text fontSize="xs" color="app.fg.subtle" mb="2">
                        PowerDNS v5.1.x では <code className="mono">PUT /zones/{'{zone_id}'}</code> の{' '}
                        <code className="mono">slave_tsig_key_ids</code> 経由で安全に更新されます。
                      </Text>
                      <Box mt="auto">
                        <select
                          id="slave-tsig-key-select"
                          className="select-native mono"
                          style={{ height: '36px', fontSize: '13px' }}
                          value={slaveTsigKey}
                          onChange={(e) => setSlaveTsigKey(e.target.value)}
                          disabled={!canWrite}
                        >
                          <option value="">未設定（TSIG 認証なし）</option>
                          {tsigKeys.map((k) => {
                            const keyId = k.id || k.name;
                            return (
                              <option key={keyId} value={keyId}>
                                {k.name} ({k.algorithm})
                              </option>
                            );
                          })}
                          {slaveTsigKey &&
                            !tsigKeys.some((k) => (k.id || k.name) === slaveTsigKey) && (
                              <option value={slaveTsigKey}>
                                {slaveTsigKey} (未登録の既存設定)
                              </option>
                            )}
                        </select>
                      </Box>
                    </Flex>

                    <Flex direction="column">
                      <Text fontSize="sm" fontWeight="600" mb="1">
                        AXFR-SOURCE (AXFR / IXFR 送信元 IP アドレス)
                      </Text>
                      <Text fontSize="xs" color="app.fg.subtle" mb="2">
                        セカンダリがプライマリへ接続する際のバインド元 IP を指定します（空欄時は OS 既定）。
                      </Text>
                      <Input
                        mt="auto"
                        className="mono"
                        size="sm"
                        placeholder="例: 192.0.2.20 (省略時は OS 既定)"
                        value={axfrSource}
                        onChange={(e) => setAxfrSource(e.target.value)}
                        disabled={!canWrite}
                      />
                    </Flex>
                  </Grid>
                </>
              ) : (
                <>
                  <Flex
                    justify="space-between"
                    align={{ base: 'flex-start', md: 'center' }}
                    direction={{ base: 'column', md: 'row' }}
                    gap="2"
                    w="full"
                  >
                    <Text fontSize="sm" color="app.fg.muted">
                      Primary / Native ({zone?.kind}) ゾーンからの外向き AXFR 許可・TSIG 認証・NOTIFY 通知先を設定します（PowerDNS v5.1.x 準拠）。
                    </Text>
                  </Flex>

                  <Box
                    py="3"
                    px="4"
                    bg="app.bg.subtle"
                    borderLeft="3px solid {colors.app.accent}"
                    fontSize="xs"
                    color="app.fg.muted"
                    w="full"
                  >
                    PowerDNS Authoritative v5.1.x では、Primary (Master) ゾーンからの配信は AXFR を使用します（
                    <code className="mono">IXFR=1</code> および{' '}
                    <code className="mono">AXFR-MASTER-TSIG</code> は Secondary / Slave ゾーンがプライマリから取得する際の設定のため、Master ゾーンでは表示していません）。
                  </Box>

                  <Grid templateColumns={{ base: '1fr', lg: 'repeat(2, 1fr)' }} gap="5" w="full">
                    <Flex direction="column">
                      <HStack justify="space-between" mb="1" wrap="wrap" gap="1">
                        <Text fontSize="sm" fontWeight="600">
                          ALLOW-AXFR-FROM (AXFR 許可サブネット CIDR / 1行1件)
                        </Text>
                        {!allowAxfrFrom.trim() && (
                          <Badge size="xs" colorPalette="gray">
                            未設定 (pdns.conf 既定を使用)
                          </Badge>
                        )}
                      </HStack>
                      <Text fontSize="xs" color="app.fg.subtle" mb="2">
                        許可する IPv4/IPv6 CIDR または <code className="mono">AUTO-NS</code> を 1 行ずつ指定します。
                      </Text>
                      <Textarea
                        mt="auto"
                        className="mono"
                        size="sm"
                        rows={4}
                        placeholder={'例:\n127.0.0.1/32\n10.0.0.0/8\nAUTO-NS'}
                        value={allowAxfrFrom}
                        onChange={(e) => setAllowAxfrFrom(e.target.value)}
                        disabled={!canWrite}
                      />
                    </Flex>

                    <Flex direction="column">
                      <HStack justify="space-between" mb="1" wrap="wrap" gap="1">
                        <Text fontSize="sm" fontWeight="600">
                          ALSO-NOTIFY (追加 NOTIFY 通知先 IP / IP:Port / 1行1件)
                        </Text>
                        {!alsoNotify.trim() && (
                          <Badge size="xs" colorPalette="gray">
                            未設定
                          </Badge>
                        )}
                      </HStack>
                      <Text fontSize="xs" color="app.fg.subtle" mb="2">
                        ゾーン更新時に NS レコード以外へ追加で NOTIFY を送信するアドレスを指定します。
                      </Text>
                      <Textarea
                        mt="auto"
                        className="mono"
                        size="sm"
                        rows={4}
                        placeholder={'例:\n192.0.2.11:53\n2001:db8::11'}
                        value={alsoNotify}
                        onChange={(e) => setAlsoNotify(e.target.value)}
                        disabled={!canWrite}
                      />
                    </Flex>
                  </Grid>

                  <Box w="full">
                    <Flex justify="space-between" align="center" mb="1" wrap="wrap" gap="2">
                      <HStack gap="2" wrap="wrap">
                        <Text fontSize="sm" fontWeight="600">
                          TSIG-ALLOW-AXFR (AXFR を許可する TSIG 鍵 / 複数選択可)
                        </Text>
                        <Badge
                          size="xs"
                          colorPalette={masterTsigKeys.length > 0 ? 'teal' : 'gray'}
                        >
                          {masterTsigKeys.length > 0
                            ? `${masterTsigKeys.length} 件選択中`
                            : '未設定'}
                        </Badge>
                      </HStack>
                      <HStack gap="3">
                        {canWrite && masterTsigKeys.length > 0 && (
                          <Button
                            type="button"
                            size="2xs"
                            variant="ghost"
                            color="app.fg.subtle"
                            onClick={() => setMasterTsigKeys([])}
                          >
                            選択をすべて解除
                          </Button>
                        )}
                        <Link
                          to="/tsig"
                          style={{ fontSize: '12px', color: 'var(--chakra-colors-app-accent)', fontWeight: 500 }}
                        >
                          TSIG 鍵管理 →
                        </Link>
                      </HStack>
                    </Flex>
                    <Text fontSize="xs" color="app.fg.subtle" mb="2.5">
                      登録済みの TSIG 鍵から選択してください（PowerDNS v5.1.x API の{' '}
                      <code className="mono">master_tsig_key_ids</code> を通じて更新します）。
                    </Text>

                    {(() => {
                      const registeredIds = new Set(tsigKeys.map((k) => k.id || k.name));
                      const extraKeys = masterTsigKeys.filter((id) => !registeredIds.has(id));
                      const toggleKey = (keyId: string) => {
                        if (!canWrite) return;
                        setMasterTsigKeys((prev) =>
                          prev.includes(keyId)
                            ? prev.filter((id) => id !== keyId)
                            : [...prev, keyId]
                        );
                      };

                      if (tsigKeys.length === 0 && extraKeys.length === 0) {
                        return (
                          <Box
                            py="3"
                            px="4"
                            border="1px dashed {colors.app.border.strong}"
                            borderRadius="6px"
                            bg="app.bg.subtle"
                          >
                            <Text fontSize="xs" color="app.fg.subtle">
                              この PowerDNS サーバには TSIG 鍵が登録されていません。
                              <Link
                                to="/tsig"
                                style={{
                                  color: 'var(--chakra-colors-app-accent)',
                                  fontWeight: 600,
                                  marginLeft: '6px',
                                }}
                              >
                                TSIG 鍵管理で作成する →
                              </Link>
                            </Text>
                          </Box>
                        );
                      }

                      return (
                        <Grid
                          templateColumns={{
                            base: '1fr',
                            sm: 'repeat(2, 1fr)',
                            lg: 'repeat(3, 1fr)',
                          }}
                          gap="2.5"
                          w="full"
                        >
                          {tsigKeys.map((k) => {
                            const keyId = k.id || k.name;
                            const checked = masterTsigKeys.includes(keyId);
                            return (
                              <Box
                                key={keyId}
                                as="label"
                                display="flex"
                                alignItems="center"
                                justifyContent="space-between"
                                gap="2"
                                px="3"
                                py="2.5"
                                borderRadius="6px"
                                border="1px solid"
                                borderColor={checked ? 'app.accent' : 'app.border'}
                                bg={checked ? 'app.bg.accent' : 'app.bg'}
                                cursor={canWrite ? 'pointer' : 'not-allowed'}
                                opacity={canWrite ? 1 : 0.7}
                                transition="all 0.12s ease"
                                _hover={canWrite ? { borderColor: 'app.accent' } : undefined}
                              >
                                <HStack gap="2.5" minW="0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!canWrite}
                                    onChange={() => toggleKey(keyId)}
                                    style={{
                                      width: '15px',
                                      height: '15px',
                                      accentColor: 'var(--chakra-colors-app-accent)',
                                      flexShrink: 0,
                                    }}
                                  />
                                  <Text
                                    className="mono"
                                    fontSize="xs"
                                    fontWeight="600"
                                    color="app.fg"
                                    truncate
                                  >
                                    {k.name}
                                  </Text>
                                </HStack>
                                <Badge size="xs" colorPalette={checked ? 'teal' : 'gray'} className="mono" flexShrink={0}>
                                  {k.algorithm}
                                </Badge>
                              </Box>
                            );
                          })}
                          {extraKeys.map((keyId) => (
                            <Box
                              key={keyId}
                              as="label"
                              display="flex"
                              alignItems="center"
                              justifyContent="space-between"
                              gap="2"
                              px="3"
                              py="2.5"
                              borderRadius="6px"
                              border="1px solid {colors.app.border.warning}"
                              bg="app.bg.warning"
                              cursor={canWrite ? 'pointer' : 'not-allowed'}
                            >
                              <HStack gap="2.5" minW="0">
                                <input
                                  type="checkbox"
                                  checked={true}
                                  disabled={!canWrite}
                                  onChange={() => toggleKey(keyId)}
                                  style={{
                                    width: '15px',
                                    height: '15px',
                                    accentColor: 'var(--chakra-colors-app-warning)',
                                    flexShrink: 0,
                                  }}
                                />
                                <Text
                                  className="mono"
                                  fontSize="xs"
                                  fontWeight="600"
                                  color="app.warning"
                                  truncate
                                >
                                  {keyId}
                                </Text>
                              </HStack>
                              <Badge size="xs" colorPalette="orange" flexShrink={0}>
                                未登録
                              </Badge>
                            </Box>
                          ))}
                        </Grid>
                      );
                    })()}
                  </Box>
                </>
              )}

              {canWrite && (
                <Flex justify="flex-start" pt="1" w="full">
                  <Button
                    id="save-transfer-policy-btn"
                    size="sm"
                    bg="#0F766E"
                    color="white"
                    _hover={{ bg: '#115E59' }}
                    loading={savingMeta}
                    onClick={handleSaveTransferPolicy}
                  >
                    <Save size={14} /> 転送ポリシーを保存
                  </Button>
                </Flex>
              )}

              <Box pt="4" borderTop="1px solid {colors.app.border}" w="full">
                <Text fontSize="xs" fontWeight="600" color="app.fg.subtle" mb="2.5">
                  PowerDNS 上の現在の全メタデータ ({metadata.length})
                </Text>
                {metadata.length === 0 ? (
                  <Text fontSize="xs" color="app.fg.faint">
                    設定されているドメインメタデータはありません。
                  </Text>
                ) : (
                  <Box overflowX="auto" w="full" maxW="100%">
                    <Table.Root size="sm" minW="460px">
                      <Table.Header>
                        <Table.Row>
                          <Table.ColumnHeader w="200px">メタデータ種別 (Kind)</Table.ColumnHeader>
                          <Table.ColumnHeader>値</Table.ColumnHeader>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {metadata.map((m) => (
                          <Table.Row key={m.kind}>
                            <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                              <Badge size="xs" colorPalette="gray">
                                {m.kind}
                              </Badge>
                            </Table.Cell>
                            <Table.Cell className="mono" fontSize="xs" color="app.fg.secondary" wordBreak="break-all">
                              {m.metadata.join(', ') || '(empty)'}
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Root>
                  </Box>
                )}
              </Box>
            </VStack>
          </Tabs.Content>

          {/* Tab 3: DNSSEC Cryptokeys */}
          <Tabs.Content value="dnssec">
            <Flex
              justify="space-between"
              align={{ base: 'stretch', sm: 'center' }}
              direction={{ base: 'column', sm: 'row' }}
              mb="4"
              gap="2"
            >
              <Text fontSize="sm" color="app.fg.muted">
                ゾーンの DNSSEC 署名鍵 (CSK / KSK / ZSK) と親ゾーン登録用 DS レコード
              </Text>
              {canWrite && (
                <Button size="sm" bg="#0F766E" color="white" onClick={handleAddCryptokey}>
                  <Shield size={14} /> CSK 鍵を生成
                </Button>
              )}
            </Flex>
            {cryptokeys.length === 0 ? (
              <Text fontSize="sm" color="app.fg.subtle" py="4">
                DNSSEC Cryptokey は設定されていません。
              </Text>
            ) : (
              <Box overflowX="auto" w="full" maxW="100%">
                <Table.Root size="sm" minW="600px">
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
              </Box>
            )}
          </Tabs.Content>

          {/* Tab 4: BIND Export */}
          <Tabs.Content value="export">
            <Flex
              justify="space-between"
              align={{ base: 'stretch', sm: 'center' }}
              direction={{ base: 'column', sm: 'row' }}
              mb="3"
              gap="2"
            >
              <Text fontSize="sm" color="app.fg.muted">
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
            </Flex>
            <Separator borderColor="app.border" mb="3" />
            <Textarea
              readOnly
              className="mono"
              fontSize="xs"
              rows={16}
              bg="app.bg.subtle"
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
            toast.success(
              `${res.zone.name} にゾーンファイルを取り込みました (${res.imported_rrsets} RRsets / ${res.imported_records} records)。`
            );
            await loadAll();
          }}
        />
      )}
    </VStack>
  );
}
