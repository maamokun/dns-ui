import React, { useEffect, useState } from 'react';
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
  Text,
  Textarea,
  VStack,
} from '@chakra-ui/react';
import { Code2, Plus, Trash2 } from 'lucide-react';
import { RRSet } from '../api/client';
import {
  buildRdataFromState,
  createEmptyFieldState,
  parseRdataToState,
  previewRdata,
  RAW_PLACEHOLDERS,
  RECORD_TYPE_HELP,
  RECORD_TYPES,
  RecordFieldState,
} from '../utils/dnsRdata';

interface Props {
  open: boolean;
  zoneName: string;
  initialRRSet: RRSet | null;
  onClose: () => void;
  onSave: (rrset: RRSet) => Promise<void>;
}

const SINGLE_LINE_TYPES = new Set(['A', 'AAAA', 'CNAME', 'NS', 'PTR']);

export function RecordEditorModal({ open, zoneName, initialRRSet, onClose, onSave }: Props) {
  const [name, setName] = useState(zoneName);
  const [rtype, setRtype] = useState<string>('A');
  const [ttl, setTtl] = useState('300');
  const [entries, setEntries] = useState<RecordFieldState[]>([
    createEmptyFieldState('A', zoneName),
  ]);
  const [rawMode, setRawMode] = useState(false);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initialRRSet) {
      const t = initialRRSet.type.toUpperCase();
      setName(initialRRSet.name);
      setRtype(t);
      setTtl(String(initialRRSet.ttl ?? 300));
      setComment(initialRRSet.comments?.[0]?.content ?? '');

      if (initialRRSet.records.length > 0) {
        const parsed = initialRRSet.records.map((r) =>
          parseRdataToState(t, r.content, r.disabled, zoneName)
        );
        const allOk = parsed.every((p) => p.parsedOk);
        setEntries(parsed.map((p) => p.state));
        setRawMode(!allOk);
      } else {
        setEntries([createEmptyFieldState(t, zoneName)]);
        setRawMode(false);
      }
    } else {
      setName(zoneName);
      setRtype('A');
      setTtl('300');
      setEntries([createEmptyFieldState('A', zoneName)]);
      setRawMode(false);
      setComment('');
    }
  }, [open, initialRRSet, zoneName]);

  const handleTypeChange = (nextType: string) => {
    setRtype(nextType);
    setError(null);
    setRawMode(false);
    setEntries([createEmptyFieldState(nextType, zoneName)]);
  };

  const handleToggleRawMode = () => {
    setError(null);
    if (!rawMode) {
      // Structured -> Raw: populate raw string from current structured fields
      setEntries((prev) =>
        prev.map((entry) => ({
          ...entry,
          raw: previewRdata(rtype, entry, false) || entry.raw,
        }))
      );
      setRawMode(true);
    } else {
      // Raw -> Structured: attempt to parse each raw line back into structured fields
      const parsed = entries.map((entry) =>
        parseRdataToState(rtype, entry.raw, entry.disabled, zoneName)
      );
      if (parsed.some((p) => !p.parsedOk)) {
        setError(
          `現在の Raw 値を ${rtype} の構造化フィールドへ解析できませんでした。形式を確認するか Raw モードのまま編集してください。`
        );
        return;
      }
      setEntries(parsed.map((p) => p.state));
      setRawMode(false);
    }
  };

  const updateEntry = (idx: number, patch: Partial<RecordFieldState>) => {
    setEntries((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const builtRecords: { content: string; disabled: boolean }[] = [];
    for (let i = 0; i < entries.length; i++) {
      const { rdata, error: rowErr } = buildRdataFromState(rtype, entries[i], rawMode);
      if (rowErr) {
        setError(entries.length > 1 ? `#${i + 1}: ${rowErr}` : rowErr);
        return;
      }
      if (rdata) {
        builtRecords.push({ content: rdata, disabled: entries[i].disabled });
      }
    }

    if (builtRecords.length === 0) {
      setError('1件以上のレコード値を入力してください。');
      return;
    }

    let fqdn = name.trim();
    if (!fqdn || fqdn === '@') {
      fqdn = zoneName;
    } else if (!fqdn.endsWith('.')) {
      fqdn = `${fqdn}.${zoneName}`;
    }

    const ttlNum = parseInt(ttl, 10);
    if (Number.isNaN(ttlNum) || ttlNum < 1) {
      setError('TTL は 1 以上の整数を指定してください。');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        name: fqdn,
        type: rtype,
        ttl: ttlNum,
        changetype: 'REPLACE',
        records: builtRecords,
        comments: comment.trim()
          ? [{ content: comment.trim(), account: 'web-client' }]
          : [],
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const typeOptions: string[] = RECORD_TYPES.includes(rtype as (typeof RECORD_TYPES)[number])
    ? [...RECORD_TYPES]
    : [rtype, ...RECORD_TYPES];

  const isSingleLine = !rawMode && SINGLE_LINE_TYPES.has(rtype);

  const renderStructuredFields = (entry: RecordFieldState, idx: number) => {
    if (rawMode) {
      return (
        <Input
          className="mono"
          size="sm"
          minW="0"
          placeholder={RAW_PLACEHOLDERS[rtype] || 'record RDATA'}
          value={entry.raw}
          onChange={(e) => updateEntry(idx, { raw: e.target.value })}
        />
      );
    }

    switch (rtype) {
      case 'A':
        return (
          <Input
            id={idx === 0 ? 'rr-a-input' : undefined}
            className="mono"
            size="sm"
            minW="0"
            placeholder="192.0.2.10"
            value={entry.value}
            onChange={(e) => updateEntry(idx, { value: e.target.value })}
          />
        );

      case 'AAAA':
        return (
          <Input
            id={idx === 0 ? 'rr-aaaa-input' : undefined}
            className="mono"
            size="sm"
            minW="0"
            placeholder="2001:db8::10"
            value={entry.value}
            onChange={(e) => updateEntry(idx, { value: e.target.value })}
          />
        );

      case 'CNAME':
      case 'NS':
      case 'PTR':
        return (
          <Input
            id={idx === 0 ? 'rr-target-input' : undefined}
            className="mono"
            size="sm"
            minW="0"
            placeholder={
              rtype === 'NS'
                ? `ns1.${zoneName}`
                : rtype === 'PTR'
                  ? 'host.example.com.'
                  : `target.${zoneName}`
            }
            value={entry.value}
            onChange={(e) => updateEntry(idx, { value: e.target.value })}
          />
        );

      case 'TXT':
        return (
          <Box w="full" minW="0">
            <Textarea
              id={idx === 0 ? 'rr-txt-input' : undefined}
              className="mono"
              size="sm"
              rows={2}
              placeholder="v=spf1 include:_spf.example.com ~all (外側の引用符は自動付与)"
              value={entry.value}
              onChange={(e) => updateEntry(idx, { value: e.target.value })}
            />
            <Text fontSize="11px" color="app.fg.subtle" mt="1">
              引用符と 255 バイト超のチャンク分割（DKIM 等）は保存時に自動整形されます。
            </Text>
          </Box>
        );

      case 'MX':
        return (
          <Grid
            templateColumns={{ base: 'minmax(0, 1fr)', sm: '110px minmax(0, 1fr)' }}
            gap="2.5"
            w="full"
          >
            <Field.Root minW="0">
              <Field.Label fontSize="xs">優先度 (Priority)</Field.Label>
              <Input
                id={idx === 0 ? 'rr-mx-priority' : undefined}
                type="number"
                min={0}
                max={65535}
                size="sm"
                className="mono"
                placeholder="10"
                value={entry.priority}
                onChange={(e) => updateEntry(idx, { priority: e.target.value })}
              />
            </Field.Root>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">メールサーバ (Exchange FQDN)</Field.Label>
              <Input
                id={idx === 0 ? 'rr-mx-target' : undefined}
                size="sm"
                className="mono"
                placeholder={`mail.${zoneName}`}
                value={entry.target}
                onChange={(e) => updateEntry(idx, { target: e.target.value })}
              />
            </Field.Root>
          </Grid>
        );

      case 'SRV':
        return (
          <VStack align="stretch" gap="2.5" w="full" minW="0">
            <Grid
              templateColumns={{ base: 'repeat(3, minmax(0, 1fr))', sm: '1fr 1fr 1fr' }}
              gap="2.5"
              w="full"
            >
              <Field.Root minW="0">
                <Field.Label fontSize="xs">優先度</Field.Label>
                <Input
                  id={idx === 0 ? 'rr-srv-priority' : undefined}
                  type="number"
                  min={0}
                  max={65535}
                  size="sm"
                  className="mono"
                  placeholder="10"
                  value={entry.priority}
                  onChange={(e) => updateEntry(idx, { priority: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">重み (Weight)</Field.Label>
                <Input
                  id={idx === 0 ? 'rr-srv-weight' : undefined}
                  type="number"
                  min={0}
                  max={65535}
                  size="sm"
                  className="mono"
                  placeholder="5"
                  value={entry.weight}
                  onChange={(e) => updateEntry(idx, { weight: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">ポート (Port)</Field.Label>
                <Input
                  id={idx === 0 ? 'rr-srv-port' : undefined}
                  type="number"
                  min={0}
                  max={65535}
                  size="sm"
                  className="mono"
                  placeholder="443"
                  value={entry.port}
                  onChange={(e) => updateEntry(idx, { port: e.target.value })}
                />
              </Field.Root>
            </Grid>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">ターゲット (Target FQDN)</Field.Label>
              <Input
                id={idx === 0 ? 'rr-srv-target' : undefined}
                size="sm"
                className="mono"
                placeholder={`svc.${zoneName}`}
                value={entry.target}
                onChange={(e) => updateEntry(idx, { target: e.target.value })}
              />
            </Field.Root>
          </VStack>
        );

      case 'CAA':
        return (
          <Grid
            templateColumns={{ base: 'minmax(0, 1fr)', sm: '90px 140px minmax(0, 1fr)' }}
            gap="2.5"
            w="full"
          >
            <Field.Root minW="0">
              <Field.Label fontSize="xs">Flags</Field.Label>
              <select
                id={idx === 0 ? 'rr-caa-flags' : undefined}
                className="select-native mono"
                style={{ height: '32px', fontSize: '13px' }}
                value={entry.caaFlags}
                onChange={(e) => updateEntry(idx, { caaFlags: e.target.value })}
              >
                <option value="0">0</option>
                <option value="128">128</option>
              </select>
            </Field.Root>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">Tag</Field.Label>
              <select
                id={idx === 0 ? 'rr-caa-tag' : undefined}
                className="select-native mono"
                style={{ height: '32px', fontSize: '13px' }}
                value={entry.caaTag}
                onChange={(e) => updateEntry(idx, { caaTag: e.target.value })}
              >
                <option value="issue">issue</option>
                <option value="issuewild">issuewild</option>
                <option value="iodef">iodef</option>
                <option value="contactemail">contactemail</option>
                <option value="contactphone">contactphone</option>
              </select>
            </Field.Root>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">Value (CA ドメイン / URL)</Field.Label>
              <Input
                id={idx === 0 ? 'rr-caa-value' : undefined}
                size="sm"
                className="mono"
                placeholder="letsencrypt.org"
                value={entry.caaValue}
                onChange={(e) => updateEntry(idx, { caaValue: e.target.value })}
              />
            </Field.Root>
          </Grid>
        );

      case 'SOA':
        return (
          <VStack align="stretch" gap="2.5" w="full" minW="0">
            <Grid templateColumns={{ base: 'minmax(0, 1fr)', sm: '1fr 1fr' }} gap="2.5" w="full">
              <Field.Root minW="0">
                <Field.Label fontSize="xs">プライマリ NS (MNAME)</Field.Label>
                <Input
                  id="rr-soa-mname"
                  size="sm"
                  className="mono"
                  placeholder={`ns1.${zoneName}`}
                  value={entry.soaMname}
                  onChange={(e) => updateEntry(idx, { soaMname: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">管理者メール (RNAME)</Field.Label>
                <Input
                  id="rr-soa-rname"
                  size="sm"
                  className="mono"
                  placeholder={`hostmaster.${zoneName}`}
                  value={entry.soaRname}
                  onChange={(e) => updateEntry(idx, { soaRname: e.target.value })}
                />
              </Field.Root>
            </Grid>
            <Grid
              templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))' }}
              gap="2.5"
              w="full"
            >
              <Field.Root minW="0">
                <Field.Label fontSize="xs">シリアル (Serial)</Field.Label>
                <Input
                  id="rr-soa-serial"
                  type="number"
                  min={0}
                  size="sm"
                  className="mono"
                  value={entry.soaSerial}
                  onChange={(e) => updateEntry(idx, { soaSerial: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Refresh (秒)</Field.Label>
                <Input
                  type="number"
                  min={0}
                  size="sm"
                  className="mono"
                  value={entry.soaRefresh}
                  onChange={(e) => updateEntry(idx, { soaRefresh: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Retry (秒)</Field.Label>
                <Input
                  type="number"
                  min={0}
                  size="sm"
                  className="mono"
                  value={entry.soaRetry}
                  onChange={(e) => updateEntry(idx, { soaRetry: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Expire (秒)</Field.Label>
                <Input
                  type="number"
                  min={0}
                  size="sm"
                  className="mono"
                  value={entry.soaExpire}
                  onChange={(e) => updateEntry(idx, { soaExpire: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Minimum TTL (秒)</Field.Label>
                <Input
                  type="number"
                  min={0}
                  size="sm"
                  className="mono"
                  value={entry.soaMinimum}
                  onChange={(e) => updateEntry(idx, { soaMinimum: e.target.value })}
                />
              </Field.Root>
            </Grid>
          </VStack>
        );

      case 'HTTPS':
      case 'SVCB':
        return (
          <VStack align="stretch" gap="2.5" w="full" minW="0">
            <Grid
              templateColumns={{ base: 'minmax(0, 1fr)', sm: '110px minmax(0, 1fr)' }}
              gap="2.5"
              w="full"
            >
              <Field.Root minW="0">
                <Field.Label fontSize="xs">優先度 (0=Alias)</Field.Label>
                <Input
                  type="number"
                  min={0}
                  max={65535}
                  size="sm"
                  className="mono"
                  placeholder="1"
                  value={entry.priority}
                  onChange={(e) => updateEntry(idx, { priority: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">ターゲット (. または FQDN)</Field.Label>
                <Input
                  size="sm"
                  className="mono"
                  placeholder="."
                  value={entry.target}
                  onChange={(e) => updateEntry(idx, { target: e.target.value })}
                />
              </Field.Root>
            </Grid>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">SvcParams (任意)</Field.Label>
              <Input
                size="sm"
                className="mono"
                placeholder='alpn="h2,h3" ipv4hint=192.0.2.10'
                value={entry.svcParams}
                onChange={(e) => updateEntry(idx, { svcParams: e.target.value })}
              />
            </Field.Root>
          </VStack>
        );

      case 'DS':
        return (
          <VStack align="stretch" gap="2.5" w="full" minW="0">
            <Grid
              templateColumns={{ base: 'minmax(0, 1fr)', sm: '110px 1fr 1fr' }}
              gap="2.5"
              w="full"
            >
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Key Tag</Field.Label>
                <Input
                  type="number"
                  min={0}
                  max={65535}
                  size="sm"
                  className="mono"
                  placeholder="12345"
                  value={entry.dsKeyTag}
                  onChange={(e) => updateEntry(idx, { dsKeyTag: e.target.value })}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Algorithm</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.dsAlg}
                  onChange={(e) => updateEntry(idx, { dsAlg: e.target.value })}
                >
                  <option value="13">13 (ECDSAP256SHA256)</option>
                  <option value="14">14 (ECDSAP384SHA384)</option>
                  <option value="15">15 (ED25519)</option>
                  <option value="8">8 (RSASHA256)</option>
                  <option value="10">10 (RSASHA512)</option>
                </select>
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Digest Type</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.dsDigestType}
                  onChange={(e) => updateEntry(idx, { dsDigestType: e.target.value })}
                >
                  <option value="2">2 (SHA-256)</option>
                  <option value="4">4 (SHA-384)</option>
                  <option value="1">1 (SHA-1)</option>
                </select>
              </Field.Root>
            </Grid>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">Digest (Hex)</Field.Label>
              <Textarea
                size="sm"
                rows={2}
                className="mono"
                placeholder="16進数ダイジェスト文字列"
                value={entry.dsDigest}
                onChange={(e) => updateEntry(idx, { dsDigest: e.target.value })}
              />
            </Field.Root>
          </VStack>
        );

      case 'TLSA':
        return (
          <VStack align="stretch" gap="2.5" w="full" minW="0">
            <Grid templateColumns={{ base: 'minmax(0, 1fr)', sm: 'repeat(3, 1fr)' }} gap="2.5" w="full">
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Usage</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.tlsaUsage}
                  onChange={(e) => updateEntry(idx, { tlsaUsage: e.target.value })}
                >
                  <option value="0">0 (PKIX-TA)</option>
                  <option value="1">1 (PKIX-EE)</option>
                  <option value="2">2 (DANE-TA)</option>
                  <option value="3">3 (DANE-EE)</option>
                </select>
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Selector</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.tlsaSelector}
                  onChange={(e) => updateEntry(idx, { tlsaSelector: e.target.value })}
                >
                  <option value="0">0 (Full Cert)</option>
                  <option value="1">1 (SPKI)</option>
                </select>
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">Matching Type</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.tlsaMatching}
                  onChange={(e) => updateEntry(idx, { tlsaMatching: e.target.value })}
                >
                  <option value="0">0 (Exact)</option>
                  <option value="1">1 (SHA-256)</option>
                  <option value="2">2 (SHA-512)</option>
                </select>
              </Field.Root>
            </Grid>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">証明書データ (Hex)</Field.Label>
              <Textarea
                size="sm"
                rows={2}
                className="mono"
                placeholder="16進数ハッシュ / 証明書データ"
                value={entry.tlsaCertData}
                onChange={(e) => updateEntry(idx, { tlsaCertData: e.target.value })}
              />
            </Field.Root>
          </VStack>
        );

      case 'SSHFP':
        return (
          <VStack align="stretch" gap="2.5" w="full" minW="0">
            <Grid templateColumns={{ base: 'minmax(0, 1fr)', sm: '1fr 1fr' }} gap="2.5" w="full">
              <Field.Root minW="0">
                <Field.Label fontSize="xs">アルゴリズム</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.sshfpAlg}
                  onChange={(e) => updateEntry(idx, { sshfpAlg: e.target.value })}
                >
                  <option value="1">1 (RSA)</option>
                  <option value="2">2 (DSA)</option>
                  <option value="3">3 (ECDSA)</option>
                  <option value="4">4 (Ed25519)</option>
                  <option value="6">6 (Ed448)</option>
                </select>
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">指紋タイプ (FP Type)</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={entry.sshfpFpType}
                  onChange={(e) => updateEntry(idx, { sshfpFpType: e.target.value })}
                >
                  <option value="1">1 (SHA-1)</option>
                  <option value="2">2 (SHA-256)</option>
                </select>
              </Field.Root>
            </Grid>
            <Field.Root minW="0">
              <Field.Label fontSize="xs">フィンガープリント (Hex)</Field.Label>
              <Input
                size="sm"
                className="mono"
                placeholder="16進数フィンガープリント"
                value={entry.sshfpFingerprint}
                onChange={(e) => updateEntry(idx, { sshfpFingerprint: e.target.value })}
              />
            </Field.Root>
          </VStack>
        );

      default:
        return (
          <Input
            className="mono"
            size="sm"
            minW="0"
            placeholder={RAW_PLACEHOLDERS[rtype] || 'record content'}
            value={entry.raw || entry.value}
            onChange={(e) => updateEntry(idx, { raw: e.target.value, value: e.target.value })}
          />
        );
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(d) => {
        if (!d.open) onClose();
      }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop bg="blackAlpha.500" backdropFilter="blur(2px)" />
        <Dialog.Positioner p="3">
          <Dialog.Content
            bg="app.bg"
            borderRadius="xl"
            boxShadow="xl"
            maxW="680px"
            w="full"
            maxH="90dvh"
            display="flex"
            flexDirection="column"
            overflow="hidden"
          >
            <form
              onSubmit={handleSubmit}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
              }}
            >
              <Dialog.Header flexShrink={0} borderBottom="1px solid {colors.app.border}">
                <Dialog.Title fontSize="lg" display="flex" alignItems="center" gap="2">
                  {initialRRSet ? 'RRset 編集' : '新規 RRset 追加'}
                  <Badge size="xs" colorPalette="teal" className="mono">
                    {rtype}
                  </Badge>
                </Dialog.Title>
              </Dialog.Header>

              <Dialog.Body flex="1" minH="0" overflowY="auto" py="4">
                <VStack align="stretch" gap="4" minW="0">
                  {error && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title wordBreak="break-word">{error}</Alert.Title>
                    </Alert.Root>
                  )}

                  <Grid
                    templateColumns={{ base: 'minmax(0, 1fr)', sm: '2fr 1fr 100px' }}
                    gap="3"
                    alignItems="start"
                    w="full"
                  >
                    <Field.Root required minW="0">
                      <Field.Label fontSize="xs">レコード名 (FQDN または相対名)</Field.Label>
                      <Input
                        id="rr-name-input"
                        size="sm"
                        className="mono"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={`www.${zoneName}`}
                        disabled={Boolean(initialRRSet)}
                      />
                      <Field.HelperText fontSize="11px">
                        末尾ドットなしの場合は自動的に <code className="mono">.{zoneName}</code> が補完されます（頂点は <code className="mono">@</code>）
                      </Field.HelperText>
                    </Field.Root>

                    <Field.Root required minW="0">
                      <Field.Label fontSize="xs">タイプ</Field.Label>
                      <select
                        id="rr-type-select"
                        className="select-native mono"
                        style={{ height: '32px', fontSize: '13px' }}
                        value={rtype}
                        onChange={(e) => handleTypeChange(e.target.value)}
                        disabled={Boolean(initialRRSet)}
                      >
                        {typeOptions.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </Field.Root>

                    <Field.Root required minW="0">
                      <Field.Label fontSize="xs">TTL (秒)</Field.Label>
                      <Input
                        id="rr-ttl-input"
                        type="number"
                        min={1}
                        size="sm"
                        className="mono"
                        value={ttl}
                        onChange={(e) => setTtl(e.target.value)}
                      />
                    </Field.Root>
                  </Grid>

                  {RECORD_TYPE_HELP[rtype] && (
                    <Text
                      fontSize="xs"
                      color="app.fg.muted"
                      bg="app.bg.subtle"
                      borderLeft="3px solid {colors.app.accent}"
                      px="3"
                      py="2"
                    >
                      {RECORD_TYPE_HELP[rtype]}
                    </Text>
                  )}

                  {/* Per-type RDATA inputs */}
                  <Box minW="0">
                    <Flex
                      justify="space-between"
                      align="center"
                      mb="2.5"
                      wrap="wrap"
                      gap="2"
                    >
                      <Text fontSize="xs" fontWeight="700" color="app.fg.secondary">
                        レコード値 ({rtype})
                      </Text>
                      <HStack gap="2" wrap="wrap">
                        <Button
                          id="rr-toggle-raw-btn"
                          type="button"
                          size="2xs"
                          variant={rawMode ? 'solid' : 'ghost'}
                          bg={rawMode ? '#334155' : undefined}
                          color={rawMode ? 'white' : 'app.fg.muted'}
                          onClick={handleToggleRawMode}
                        >
                          <Code2 size={12} /> {rawMode ? '構造化入力へ戻る' : 'Raw 直接入力'}
                        </Button>
                        {rtype !== 'SOA' && (
                          <Button
                            id="rr-add-value-btn"
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              setEntries((prev) => [
                                ...prev,
                                createEmptyFieldState(rtype, zoneName),
                              ])
                            }
                          >
                            <Plus size={14} /> 値を追加
                          </Button>
                        )}
                      </HStack>
                    </Flex>

                    <VStack align="stretch" gap="3" minW="0">
                      {entries.map((entry, idx) => {
                        const livePreview = previewRdata(rtype, entry, rawMode);
                        if (isSingleLine || rawMode) {
                          return (
                            <HStack key={idx} gap="2" align="center" w="full" minW="0">
                              <Box flex="1" minW="0">
                                {renderStructuredFields(entry, idx)}
                              </Box>
                              <Button
                                type="button"
                                size="xs"
                                flexShrink={0}
                                variant={entry.disabled ? 'solid' : 'outline'}
                                colorPalette={entry.disabled ? 'orange' : 'gray'}
                                onClick={() => updateEntry(idx, { disabled: !entry.disabled })}
                              >
                                {entry.disabled ? '無効' : '有効'}
                              </Button>
                              {entries.length > 1 && (
                                <Button
                                  type="button"
                                  size="xs"
                                  flexShrink={0}
                                  variant="ghost"
                                  colorPalette="red"
                                  onClick={() =>
                                    setEntries((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                >
                                  <Trash2 size={14} />
                                </Button>
                              )}
                            </HStack>
                          );
                        }

                        return (
                          <Box
                            key={idx}
                            pt={idx > 0 ? '3' : '0'}
                            borderTop={idx > 0 ? '1px solid {colors.app.border}' : 'none'}
                            w="full"
                            minW="0"
                          >
                            <Flex
                              justify="space-between"
                              align="center"
                              mb="2"
                              gap="2"
                              wrap="wrap"
                            >
                              <HStack gap="2" minW="0">
                                {entries.length > 1 && (
                                  <Badge size="xs" colorPalette="gray" className="mono">
                                    #{idx + 1}
                                  </Badge>
                                )}
                                {livePreview && (
                                  <Text
                                    fontSize="11px"
                                    color="app.fg.subtle"
                                    className="mono"
                                    wordBreak="break-all"
                                  >
                                    RDATA: {livePreview}
                                  </Text>
                                )}
                              </HStack>
                              <HStack gap="1.5" flexShrink={0}>
                                <Button
                                  type="button"
                                  size="2xs"
                                  variant={entry.disabled ? 'solid' : 'outline'}
                                  colorPalette={entry.disabled ? 'orange' : 'gray'}
                                  onClick={() => updateEntry(idx, { disabled: !entry.disabled })}
                                >
                                  {entry.disabled ? '無効' : '有効'}
                                </Button>
                                {entries.length > 1 && (
                                  <Button
                                    type="button"
                                    size="2xs"
                                    variant="ghost"
                                    colorPalette="red"
                                    onClick={() =>
                                      setEntries((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                  >
                                    <Trash2 size={13} />
                                  </Button>
                                )}
                              </HStack>
                            </Flex>
                            {renderStructuredFields(entry, idx)}
                          </Box>
                        );
                      })}
                    </VStack>
                  </Box>

                  <Field.Root minW="0">
                    <Field.Label fontSize="xs">コメント (任意)</Field.Label>
                    <Input
                      size="sm"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="例: Production ingress VIP"
                    />
                  </Field.Root>
                </VStack>
              </Dialog.Body>

              <Dialog.Footer
                gap="2"
                flexShrink={0}
                flexWrap="wrap"
                borderTop="1px solid {colors.app.border}"
              >
                <Button type="button" size="sm" variant="outline" onClick={onClose} disabled={saving}>
                  キャンセル
                </Button>
                <Button
                  id="rr-save-submit"
                  type="submit"
                  size="sm"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={saving}
                >
                  保存 (PATCH)
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
