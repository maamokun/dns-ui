import React, { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Box,
  Button,
  Dialog,
  Field,
  Flex,
  Grid,
  HStack,
  Input,
  Portal,
  Separator,
  Table,
  Text,
  Textarea,
  VStack,
} from '@chakra-ui/react';
import {
  CheckCircle2,
  Edit3,
  Layers,
  Play,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  TransferPolicyApplyResult,
  TransferPolicyGroupDto,
  TransferPolicyGroupMutationResponse,
  TsigKey,
  Zone,
} from '../api/client';

interface Props {
  serverId: string;
  groups: TransferPolicyGroupDto[];
  zones: Zone[];
  tsigKeys: TsigKey[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
}

function parseLines(raw: string): string[] {
  return raw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isSecondaryZoneKind(kind: string): boolean {
  return kind === 'Slave' || kind === 'Consumer';
}

export function TransferPolicyGroupsPanel({
  serverId,
  groups,
  zones,
  tsigKeys,
  canWrite,
  onChanged,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastApply, setLastApply] = useState<TransferPolicyApplyResult | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);

  // Modal editor state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<TransferPolicyGroupDto | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [zoneRole, setZoneRole] = useState<'primary' | 'secondary'>('primary');
  const [allowAxfrFrom, setAllowAxfrFrom] = useState('');
  const [masterTsigKeys, setMasterTsigKeys] = useState<string[]>([]);
  const [alsoNotify, setAlsoNotify] = useState('');
  const [ixfrEnabled, setIxfrEnabled] = useState(false);
  const [slaveTsigKey, setSlaveTsigKey] = useState('');
  const [axfrSource, setAxfrSource] = useState('');
  const [selectedZones, setSelectedZones] = useState<string[]>([]);

  const [zoneSearch, setZoneSearch] = useState('');
  const [showAllKinds, setShowAllKinds] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingGroup(null);
    setName('');
    setDescription('');
    setZoneRole('primary');
    setAllowAxfrFrom('');
    setMasterTsigKeys([]);
    setAlsoNotify('');
    setIxfrEnabled(false);
    setSlaveTsigKey('');
    setAxfrSource('');
    setSelectedZones([]);
    setZoneSearch('');
    setShowAllKinds(false);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (g: TransferPolicyGroupDto) => {
    setEditingGroup(g);
    setName(g.name);
    setDescription(g.description);
    setZoneRole(g.zone_role);
    setAllowAxfrFrom(g.allow_axfr_from.join('\n'));
    setMasterTsigKeys(g.master_tsig_key_ids);
    setAlsoNotify(g.also_notify.join('\n'));
    setIxfrEnabled(g.ixfr_enabled);
    setSlaveTsigKey(g.slave_tsig_key_id);
    setAxfrSource(g.axfr_source);
    setSelectedZones(g.zone_ids);
    setZoneSearch('');
    setShowAllKinds(false);
    setModalError(null);
    setModalOpen(true);
  };

  const filteredCandidateZones = useMemo(() => {
    const q = zoneSearch.trim().toLowerCase();
    return zones.filter((z) => {
      if (!showAllKinds) {
        const secondary = isSecondaryZoneKind(z.kind);
        if (zoneRole === 'secondary' && !secondary) return false;
        if (zoneRole === 'primary' && secondary) return false;
      }
      if (q && !z.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [zones, zoneRole, zoneSearch, showAllKinds]);

  const toggleZone = (zoneId: string) => {
    setSelectedZones((prev) =>
      prev.includes(zoneId) ? prev.filter((id) => id !== zoneId) : [...prev, zoneId]
    );
  };

  const selectAllFilteredZones = () => {
    setSelectedZones((prev) => {
      const next = new Set(prev);
      for (const z of filteredCandidateZones) {
        next.add(z.id || z.name);
      }
      return Array.from(next);
    });
  };

  const saveGroup = async (applyImmediately: boolean) => {
    if (!name.trim()) {
      setModalError('グループ名を入力してください。');
      return;
    }
    setSaving(true);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        zone_role: zoneRole,
        allow_axfr_from: parseLines(allowAxfrFrom),
        master_tsig_key_ids: masterTsigKeys,
        also_notify: parseLines(alsoNotify),
        ixfr_enabled: ixfrEnabled,
        slave_tsig_key_id: slaveTsigKey.trim(),
        axfr_source: axfrSource.trim(),
        zone_ids: selectedZones,
        apply_immediately: applyImmediately,
      };

      let res: TransferPolicyGroupMutationResponse;
      if (editingGroup) {
        res = await apiFetch<TransferPolicyGroupMutationResponse>(
          `/servers/${serverId}/transfer-policy-groups/${editingGroup.id}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        );
      } else {
        res = await apiFetch<TransferPolicyGroupMutationResponse>(
          `/servers/${serverId}/transfer-policy-groups`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
      }

      if (res.apply_result) {
        setLastApply(res.apply_result);
        setNotice(
          `グループ "${res.group.name}" を保存し、${res.apply_result.succeeded} / ${res.apply_result.total} ゾーンへ一括適用しました。`
        );
      } else {
        setNotice(
          `グループ "${res.group.name}" を${editingGroup ? '更新' : '作成'}しました（所属ゾーン: ${res.group.zone_ids.length} 件）。`
        );
      }
      setModalOpen(false);
      await onChanged();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'グループの保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyGroup = async (g: TransferPolicyGroupDto) => {
    if (g.zone_ids.length === 0) {
      setError(`グループ "${g.name}" には所属ゾーンがありません。編集からゾーンを追加してください。`);
      return;
    }
    setApplyingId(g.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<TransferPolicyApplyResult>(
        `/servers/${serverId}/transfer-policy-groups/${g.id}/apply`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      setLastApply(res);
      setNotice(
        `グループ "${g.name}" の転送ポリシーを ${res.succeeded} / ${res.total} ゾーンへ一括適用しました。`
      );
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '一括適用に失敗しました。');
    } finally {
      setApplyingId(null);
    }
  };

  const handleDeleteGroup = async (g: TransferPolicyGroupDto) => {
    if (
      !window.confirm(
        `転送ポリシーグループ "${g.name}" を削除しますか？\n（PowerDNS 上のゾーン自体は削除されません）`
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/servers/${serverId}/transfer-policy-groups/${g.id}`, {
        method: 'DELETE',
      });
      setNotice(`グループ "${g.name}" を削除しました。`);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'グループの削除に失敗しました。');
    }
  };

  return (
    <VStack align="stretch" gap="5" w="full" minW="0">
      <Flex
        justify="space-between"
        align={{ base: 'stretch', sm: 'center' }}
        direction={{ base: 'column', sm: 'row' }}
        gap="3"
        w="full"
      >
        <Box minW="0">
          <Text fontSize="sm" color="#475569">
            複数ゾーンで共通の AXFR 許可・TSIG 鍵・NOTIFY 通知先をグループとして定義し、所属する全ゾーンへ一括変更・一括反映できます（PowerDNS v5.1.x 準拠）。
          </Text>
        </Box>
        {canWrite && (
          <Button
            id="create-policy-group-btn"
            size="sm"
            bg="#0F766E"
            color="white"
            _hover={{ bg: '#115E59' }}
            flexShrink={0}
            onClick={openCreateModal}
          >
            <Plus size={14} /> 新規グループ作成
          </Button>
        )}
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

      {/* Latest Bulk Apply Summary */}
      {lastApply && (
        <Box
          id="policy-group-apply-summary"
          p="3.5"
          bg={lastApply.failed === 0 ? '#F0FDFA' : '#FFFBEB'}
          border="1px solid"
          borderColor={lastApply.failed === 0 ? '#99F6E4' : '#FDE68A'}
          borderLeft="4px solid"
          borderLeftColor={lastApply.failed === 0 ? '#0F766E' : '#D97706'}
          borderRadius="6px"
          w="full"
          minW="0"
        >
          <Flex justify="space-between" align="center" gap="2" mb="2" wrap="wrap">
            <HStack gap="2" wrap="wrap">
              <CheckCircle2 size={15} color={lastApply.failed === 0 ? '#0F766E' : '#B45309'} />
              <Text fontSize="xs" fontWeight="700" color="#0F172A">
                一括適用結果: {lastApply.group_name}
              </Text>
              <Badge size="xs" colorPalette="teal" className="mono">
                成功 {lastApply.succeeded} / {lastApply.total}
              </Badge>
              {lastApply.failed > 0 && (
                <Badge size="xs" colorPalette="red" className="mono">
                  失敗 {lastApply.failed}
                </Badge>
              )}
            </HStack>
            <Button
              type="button"
              size="2xs"
              variant="ghost"
              color="#64748B"
              onClick={() => setLastApply(null)}
            >
              <X size={14} />
            </Button>
          </Flex>
          <HStack gap="1.5" wrap="wrap">
            {lastApply.results.map((r) => (
              <Badge
                key={r.zone_id}
                size="xs"
                colorPalette={r.ok ? 'green' : 'red'}
                className="mono"
                title={r.error || '適用成功'}
              >
                {r.ok ? '✓' : '✕'} {r.zone_id}
                {r.error ? ` (${r.error})` : ''}
              </Badge>
            ))}
          </HStack>
        </Box>
      )}

      {/* Groups Table */}
      <Box overflowX="auto" w="full" maxW="100%">
        <Table.Root size="sm" minW="760px">
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader whiteSpace="nowrap" minW="160px">
                グループ名
              </Table.ColumnHeader>
              <Table.ColumnHeader whiteSpace="nowrap" w="96px">
                種別
              </Table.ColumnHeader>
              <Table.ColumnHeader whiteSpace="nowrap" minW="240px">
                ポリシー設定サマリー
              </Table.ColumnHeader>
              <Table.ColumnHeader whiteSpace="nowrap" minW="180px">
                所属ゾーン
              </Table.ColumnHeader>
              <Table.ColumnHeader whiteSpace="nowrap" textAlign="right" w="170px">
                操作
              </Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {groups.map((g) => (
              <Table.Row key={g.id} _hover={{ bg: '#F8FAFC' }}>
                <Table.Cell verticalAlign="top">
                  <HStack gap="1.5" align="center">
                    <Box flexShrink={0}>
                      <Layers size={14} color="#0F766E" />
                    </Box>
                    <Text fontWeight="600" fontSize="sm" color="#0F172A" wordBreak="break-word">
                      {g.name}
                    </Text>
                  </HStack>
                  {g.description && (
                    <Text fontSize="xs" color="#64748B" mt="0.5" wordBreak="break-word">
                      {g.description}
                    </Text>
                  )}
                </Table.Cell>
                <Table.Cell verticalAlign="top">
                  <Badge size="xs" colorPalette={g.zone_role === 'secondary' ? 'orange' : 'teal'}>
                    {g.zone_role === 'secondary' ? 'Secondary' : 'Primary'}
                  </Badge>
                </Table.Cell>
                <Table.Cell verticalAlign="top" fontSize="xs" className="mono" color="#334155">
                  {g.zone_role === 'secondary' ? (
                    <VStack align="start" gap="0.5">
                      <Text>IXFR: {g.ixfr_enabled ? '1 (有効)' : 'OFF'}</Text>
                      <Text wordBreak="break-word">TSIG: {g.slave_tsig_key_id || '(未設定)'}</Text>
                      {g.axfr_source && <Text wordBreak="break-word">SRC: {g.axfr_source}</Text>}
                    </VStack>
                  ) : (
                    <VStack align="start" gap="0.5">
                      <Text wordBreak="break-word">
                        AXFR: {g.allow_axfr_from.join(', ') || '(pdns.conf 既定)'}
                      </Text>
                      <Text wordBreak="break-word">
                        TSIG: {g.master_tsig_key_ids.join(', ') || '(未設定)'}
                      </Text>
                      <Text wordBreak="break-word">
                        NOTIFY: {g.also_notify.join(', ') || '(NS のみ)'}
                      </Text>
                    </VStack>
                  )}
                </Table.Cell>
                <Table.Cell verticalAlign="top">
                  <VStack align="start" gap="1">
                    <Badge size="xs" colorPalette="blue" className="mono">
                      {g.zone_ids.length} zones
                    </Badge>
                    {g.zone_ids.length > 0 && (
                      <HStack gap="1" wrap="wrap">
                        {g.zone_ids.slice(0, 4).map((zid) => (
                          <Link
                            key={zid}
                            to="/zones/$zoneId"
                            params={{ zoneId: zid }}
                            style={{ fontSize: '11px', color: '#0F766E' }}
                            className="mono"
                          >
                            {zid}
                          </Link>
                        ))}
                        {g.zone_ids.length > 4 && (
                          <Text fontSize="11px" color="#64748B">
                            +{g.zone_ids.length - 4} 件
                          </Text>
                        )}
                      </HStack>
                    )}
                  </VStack>
                </Table.Cell>
                <Table.Cell textAlign="right" verticalAlign="top">
                  {canWrite && (
                    <HStack justify="flex-end" gap="1">
                      <Button
                        size="xs"
                        variant="outline"
                        color="#0F766E"
                        borderColor="#0F766E"
                        loading={applyingId === g.id}
                        disabled={g.zone_ids.length === 0}
                        onClick={() => void handleApplyGroup(g)}
                      >
                        <Play size={12} /> 一括適用
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => openEditModal(g)}
                        title="編集"
                      >
                        <Edit3 size={13} />
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        colorPalette="red"
                        onClick={() => void handleDeleteGroup(g)}
                        title="削除"
                      >
                        <Trash2 size={13} />
                      </Button>
                    </HStack>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
            {groups.length === 0 && (
              <Table.Row>
                <Table.Cell colSpan={5} textAlign="center" py="8" color="#64748B">
                  転送ポリシーグループはまだありません。「新規グループ作成」から複数ゾーン共通の設定を作成できます。
                </Table.Cell>
              </Table.Row>
            )}
          </Table.Body>
        </Table.Root>
      </Box>

      {/* Create / Edit Group Modal */}
      <Dialog.Root
        open={modalOpen}
        onOpenChange={(d) => {
          if (!d.open && !saving) setModalOpen(false);
        }}
        placement="center"
        scrollBehavior="inside"
      >
        <Portal>
          <Dialog.Backdrop bg="blackAlpha.500" backdropFilter="blur(2px)" />
          <Dialog.Positioner p={{ base: '2', sm: '4' }}>
            <Dialog.Content
              bg="white"
              borderRadius="xl"
              boxShadow="xl"
              maxW="840px"
              w="full"
              maxH="90dvh"
              display="flex"
              flexDirection="column"
              overflow="hidden"
            >
              <Dialog.Header
                flexShrink={0}
                borderBottom="1px solid #E2E8F0"
                display="flex"
                justifyContent="space-between"
                alignItems="center"
              >
                <Dialog.Title fontSize="lg" display="flex" alignItems="center" gap="2">
                  <Layers size={18} color="#0F766E" />
                  {editingGroup
                    ? `転送ポリシーグループ編集 (${editingGroup.name})`
                    : '新規転送ポリシーグループ作成'}
                </Dialog.Title>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  color="#64748B"
                  onClick={() => setModalOpen(false)}
                >
                  <X size={16} />
                </Button>
              </Dialog.Header>

              <Dialog.Body flex="1" minH="0" overflowY="auto" py="4">
                <VStack align="stretch" gap="5" minW="0">
                  {modalError && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title wordBreak="break-word">{modalError}</Alert.Title>
                    </Alert.Root>
                  )}

                  {/* Group Metadata */}
                  <Grid
                    templateColumns={{ base: 'minmax(0, 1fr)', md: '1.3fr 1fr 1.5fr' }}
                    gap="3"
                    w="full"
                  >
                    <Field.Root required minW="0">
                      <Field.Label fontSize="xs">グループ名</Field.Label>
                      <Input
                        id="policy-group-name-input"
                        size="sm"
                        placeholder="例: NSD セカンダリ群"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </Field.Root>
                    <Field.Root minW="0">
                      <Field.Label fontSize="xs">対象ゾーン役割</Field.Label>
                      <select
                        id="policy-group-role-select"
                        className="select-native"
                        style={{ height: '32px', fontSize: '13px' }}
                        value={zoneRole}
                        onChange={(e) =>
                          setZoneRole(e.target.value as 'primary' | 'secondary')
                        }
                      >
                        <option value="primary">Primary (Master / Native 用)</option>
                        <option value="secondary">Secondary (Slave / Consumer 用)</option>
                      </select>
                    </Field.Root>
                    <Field.Root minW="0">
                      <Field.Label fontSize="xs">説明 / メモ (任意)</Field.Label>
                      <Input
                        size="sm"
                        placeholder="例: 10.46.78.2 向け標準 AXFR 設定"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                      />
                    </Field.Root>
                  </Grid>

                  <Separator borderColor="#E2E8F0" />

                  {/* Policy Settings */}
                  {zoneRole === 'secondary' ? (
                    <VStack align="stretch" gap="4" minW="0">
                      <HStack
                        py="2.5"
                        px="3"
                        bg="#F8FAFC"
                        borderRadius="6px"
                        justify="space-between"
                        wrap="wrap"
                        gap="2"
                      >
                        <HStack gap="2.5">
                          <input
                            id="pg-ixfr-checkbox"
                            type="checkbox"
                            checked={ixfrEnabled}
                            onChange={(e) => setIxfrEnabled(e.target.checked)}
                            style={{ width: '15px', height: '15px', accentColor: '#0F766E' }}
                          />
                          <label htmlFor="pg-ixfr-checkbox" style={{ cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}>
                            IXFR（増分ゾーン転送）を有効化 (IXFR=1)
                          </label>
                        </HStack>
                        <Badge size="xs" colorPalette={ixfrEnabled ? 'teal' : 'gray'}>
                          {ixfrEnabled ? 'IXFR=1' : 'AXFR のみ'}
                        </Badge>
                      </HStack>

                      <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: '1fr 1fr' }} gap="4" w="full">
                        <Field.Root minW="0">
                          <Field.Label fontSize="xs">AXFR-MASTER-TSIG (使用する TSIG 鍵)</Field.Label>
                          <select
                            className="select-native mono"
                            style={{ height: '34px', fontSize: '13px' }}
                            value={slaveTsigKey}
                            onChange={(e) => setSlaveTsigKey(e.target.value)}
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
                          </select>
                        </Field.Root>
                        <Field.Root minW="0">
                          <Field.Label fontSize="xs">AXFR-SOURCE (送信元 IP / 任意)</Field.Label>
                          <Input
                            size="sm"
                            className="mono"
                            placeholder="例: 192.0.2.20"
                            value={axfrSource}
                            onChange={(e) => setAxfrSource(e.target.value)}
                          />
                        </Field.Root>
                      </Grid>
                    </VStack>
                  ) : (
                    <VStack align="stretch" gap="4" minW="0">
                      <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: '1fr 1fr' }} gap="4" w="full">
                        <Field.Root minW="0">
                          <Field.Label fontSize="xs">
                            ALLOW-AXFR-FROM (AXFR 許可 CIDR / 1行1件)
                          </Field.Label>
                          <Textarea
                            id="pg-allow-axfr-textarea"
                            className="mono"
                            size="sm"
                            rows={3}
                            placeholder={'例:\n10.46.78.2/32\n127.0.0.1/32'}
                            value={allowAxfrFrom}
                            onChange={(e) => setAllowAxfrFrom(e.target.value)}
                          />
                        </Field.Root>
                        <Field.Root minW="0">
                          <Field.Label fontSize="xs">
                            ALSO-NOTIFY (NOTIFY 通知先 IP / IP:Port / 1行1件)
                          </Field.Label>
                          <Textarea
                            id="pg-also-notify-textarea"
                            className="mono"
                            size="sm"
                            rows={3}
                            placeholder={'例:\n10.46.78.2'}
                            value={alsoNotify}
                            onChange={(e) => setAlsoNotify(e.target.value)}
                          />
                        </Field.Root>
                      </Grid>

                      <Box minW="0">
                        <Flex justify="space-between" align="center" mb="1.5" wrap="wrap" gap="2">
                          <HStack gap="2">
                            <Text fontSize="xs" fontWeight="600" color="#334155">
                              TSIG-ALLOW-AXFR (AXFR 許可 TSIG 鍵 / 複数選択可)
                            </Text>
                            <Badge size="xs" colorPalette={masterTsigKeys.length > 0 ? 'teal' : 'gray'}>
                              {masterTsigKeys.length > 0 ? `${masterTsigKeys.length} 件選択` : '未設定'}
                            </Badge>
                          </HStack>
                          <Link to="/tsig" style={{ fontSize: '12px', color: '#0F766E' }}>
                            TSIG 鍵管理 →
                          </Link>
                        </Flex>
                        {tsigKeys.length === 0 ? (
                          <Text fontSize="xs" color="#64748B">
                            登録済みの TSIG 鍵はありません。
                          </Text>
                        ) : (
                          <Grid
                            templateColumns={{ base: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }}
                            gap="2"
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
                                  px="2.5"
                                  py="2"
                                  borderRadius="6px"
                                  border="1px solid"
                                  borderColor={checked ? '#0F766E' : '#E2E8F0'}
                                  bg={checked ? '#F0FDFA' : '#FFFFFF'}
                                  cursor="pointer"
                                >
                                  <HStack gap="2" minW="0">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        setMasterTsigKeys((prev) =>
                                          prev.includes(keyId)
                                            ? prev.filter((id) => id !== keyId)
                                            : [...prev, keyId]
                                        )
                                      }
                                      style={{ accentColor: '#0F766E', flexShrink: 0 }}
                                    />
                                    <Text className="mono" fontSize="xs" fontWeight="600" truncate>
                                      {k.name}
                                    </Text>
                                  </HStack>
                                  <Badge size="xs" colorPalette={checked ? 'teal' : 'gray'} className="mono" flexShrink={0}>
                                    {k.algorithm}
                                  </Badge>
                                </Box>
                              );
                            })}
                          </Grid>
                        )}
                      </Box>
                    </VStack>
                  )}

                  <Separator borderColor="#E2E8F0" />

                  {/* Zone Membership Selector */}
                  <Box minW="0">
                    <Flex justify="space-between" align="center" mb="2" wrap="wrap" gap="2">
                      <HStack gap="2" wrap="wrap">
                        <Text fontSize="xs" fontWeight="700" color="#334155">
                          所属ゾーンの選択
                        </Text>
                        <Badge size="xs" colorPalette="blue" className="mono">
                          {selectedZones.length} 件選択中
                        </Badge>
                      </HStack>
                      <HStack gap="1.5" wrap="wrap">
                        <Button
                          type="button"
                          size="2xs"
                          variant="outline"
                          onClick={selectAllFilteredZones}
                        >
                          表示中を全選択
                        </Button>
                        <Button
                          type="button"
                          size="2xs"
                          variant="ghost"
                          color="#64748B"
                          onClick={() => setSelectedZones([])}
                        >
                          すべて解除
                        </Button>
                      </HStack>
                    </Flex>

                    <Flex gap="2" mb="2.5" wrap="wrap" align="center">
                      <HStack gap="1.5" flex="1" minW="180px">
                        <Search size={13} color="#64748B" />
                        <Input
                          size="xs"
                          placeholder="ゾーン名で絞り込み..."
                          value={zoneSearch}
                          onChange={(e) => setZoneSearch(e.target.value)}
                        />
                      </HStack>
                      <HStack gap="1.5">
                        <input
                          id="pg-show-all-kinds"
                          type="checkbox"
                          checked={showAllKinds}
                          onChange={(e) => setShowAllKinds(e.target.checked)}
                          style={{ accentColor: '#0F766E' }}
                        />
                        <label htmlFor="pg-show-all-kinds" style={{ fontSize: '12px', color: '#64748B', cursor: 'pointer' }}>
                          全種別を表示
                        </label>
                      </HStack>
                    </Flex>

                    <Box
                      maxH="200px"
                      overflowY="auto"
                      border="1px solid #E2E8F0"
                      borderRadius="6px"
                      p="2"
                      bg="#F8FAFC"
                    >
                      {filteredCandidateZones.length === 0 ? (
                        <Text fontSize="xs" color="#64748B" py="3" textAlign="center">
                          一致するゾーンがありません。
                        </Text>
                      ) : (
                        <Grid
                          templateColumns={{ base: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }}
                          gap="1.5"
                          w="full"
                        >
                          {filteredCandidateZones.map((z) => {
                            const zid = z.id || z.name;
                            const checked = selectedZones.includes(zid);
                            return (
                              <Box
                                key={zid}
                                as="label"
                                display="flex"
                                alignItems="center"
                                justifyContent="space-between"
                                gap="2"
                                px="2.5"
                                py="1.5"
                                borderRadius="5px"
                                border="1px solid"
                                borderColor={checked ? '#0F766E' : '#E2E8F0'}
                                bg={checked ? '#F0FDFA' : '#FFFFFF'}
                                cursor="pointer"
                              >
                                <HStack gap="2" minW="0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleZone(zid)}
                                    style={{ accentColor: '#0F766E', flexShrink: 0 }}
                                  />
                                  <Text className="mono" fontSize="xs" fontWeight="600" truncate>
                                    {z.name}
                                  </Text>
                                </HStack>
                                <Badge size="xs" colorPalette={isSecondaryZoneKind(z.kind) ? 'orange' : 'gray'} flexShrink={0}>
                                  {z.kind}
                                </Badge>
                              </Box>
                            );
                          })}
                        </Grid>
                      )}
                    </Box>
                  </Box>
                </VStack>
              </Dialog.Body>

              <Dialog.Footer
                flexShrink={0}
                borderTop="1px solid #E2E8F0"
                justifyContent="space-between"
                flexWrap="wrap"
                gap="2"
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setModalOpen(false)}
                  disabled={saving}
                >
                  キャンセル
                </Button>
                <HStack gap="2" wrap="wrap">
                  <Button
                    id="pg-save-only-btn"
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={saving}
                    onClick={() => void saveGroup(false)}
                  >
                    <Save size={14} /> 保存のみ
                  </Button>
                  <Button
                    id="pg-save-and-apply-btn"
                    type="button"
                    size="sm"
                    bg="#0F766E"
                    color="white"
                    _hover={{ bg: '#115E59' }}
                    loading={saving}
                    disabled={selectedZones.length === 0}
                    onClick={() => void saveGroup(true)}
                  >
                    <Play size={14} /> 保存して {selectedZones.length} ゾーンへ一括適用
                  </Button>
                </HStack>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </VStack>
  );
}
