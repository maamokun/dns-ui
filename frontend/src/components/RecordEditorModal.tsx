import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  Field,
  Grid,
  HStack,
  Input,
  Portal,
  Text,
  VStack,
} from '@chakra-ui/react';
import { Plus, Trash2 } from 'lucide-react';
import { DnsRecord, RRSet } from '../api/client';

const RECORD_TYPES = [
  'A',
  'AAAA',
  'CNAME',
  'MX',
  'TXT',
  'NS',
  'SRV',
  'CAA',
  'PTR',
  'SOA',
  'TLSA',
  'SSHFP',
];

const PLACEHOLDERS: Record<string, string> = {
  A: '192.0.2.10',
  AAAA: '2001:db8::10',
  CNAME: 'target.example.com.',
  MX: '10 mail.example.com.',
  TXT: '"v=spf1 -all"',
  NS: 'ns1.example.com.',
  SRV: '10 5 443 svc.example.com.',
  CAA: '0 issue "letsencrypt.org"',
  PTR: 'host.example.com.',
  SOA: 'ns1.example.com. hostmaster.example.com. 2026121701 10800 3600 604800 3600',
};

interface Props {
  open: boolean;
  zoneName: string;
  initialRRSet: RRSet | null;
  onClose: () => void;
  onSave: (rrset: RRSet) => Promise<void>;
}

export function RecordEditorModal({ open, zoneName, initialRRSet, onClose, onSave }: Props) {
  const [name, setName] = useState(zoneName);
  const [rtype, setRtype] = useState('A');
  const [ttl, setTtl] = useState('300');
  const [records, setRecords] = useState<DnsRecord[]>([{ content: '', disabled: false }]);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      if (initialRRSet) {
        setName(initialRRSet.name);
        setRtype(initialRRSet.type);
        setTtl(String(initialRRSet.ttl ?? 300));
        setRecords(
          initialRRSet.records.length > 0
            ? initialRRSet.records.map((r) => ({ ...r }))
            : [{ content: '', disabled: false }]
        );
        setComment(initialRRSet.comments?.[0]?.content ?? '');
      } else {
        setName(zoneName);
        setRtype('A');
        setTtl('300');
        setRecords([{ content: '', disabled: false }]);
        setComment('');
      }
    }
  }, [open, initialRRSet, zoneName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = records
      .map((r) => ({ content: r.content.trim(), disabled: r.disabled }))
      .filter((r) => r.content.length > 0);
    if (cleaned.length === 0) {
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
      setError('TTL は1以上の整数を指定してください。');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        name: fqdn,
        type: rtype,
        ttl: ttlNum,
        changetype: 'REPLACE',
        records: cleaned,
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
            bg="white"
            borderRadius="xl"
            boxShadow="xl"
            maxW="600px"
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
              <Dialog.Header flexShrink={0}>
                <Dialog.Title fontSize="lg">
                  {initialRRSet ? 'RRset 編集' : '新規 RRset 追加'}
                </Dialog.Title>
              </Dialog.Header>
              <Dialog.Body flex="1" minH="0" overflowY="auto">
                <VStack align="stretch" gap="4">
                  {error && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title>{error}</Alert.Title>
                    </Alert.Root>
                  )}

                  <Grid
                    templateColumns={{ base: 'minmax(0, 1fr)', sm: '2fr 1fr 100px' }}
                    gap="3"
                    alignItems="start"
                    w="full"
                  >
                    <Field.Root required minW="0">
                      <Field.Label fontSize="sm">レコード名 (FQDN または相対名)</Field.Label>
                      <Input
                        id="rr-name-input"
                        className="mono"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={`www.${zoneName}`}
                        disabled={Boolean(initialRRSet)}
                      />
                      <Field.HelperText fontSize="xs">
                        末尾ドットなしの場合は自動的に <code className="mono">.{zoneName}</code> が補完されます
                      </Field.HelperText>
                    </Field.Root>

                    <Field.Root required minW="0">
                      <Field.Label fontSize="sm">タイプ</Field.Label>
                      <select
                        id="rr-type-select"
                        className="select-native mono"
                        value={rtype}
                        onChange={(e) => setRtype(e.target.value)}
                        disabled={Boolean(initialRRSet)}
                      >
                        {RECORD_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </Field.Root>

                    <Field.Root required minW="0">
                      <Field.Label fontSize="sm">TTL (秒)</Field.Label>
                      <Input
                        id="rr-ttl-input"
                        type="number"
                        min={1}
                        className="mono"
                        value={ttl}
                        onChange={(e) => setTtl(e.target.value)}
                      />
                    </Field.Root>
                  </Grid>

                  <Box minW="0">
                    <HStack justify="space-between" mb="2" wrap="wrap" gap="2">
                      <Text fontSize="sm" fontWeight="500">
                        レコード値 (RDATA)
                      </Text>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          setRecords((prev) => [...prev, { content: '', disabled: false }])
                        }
                      >
                        <Plus size={14} /> 値を追加
                      </Button>
                    </HStack>
                    <VStack align="stretch" gap="2">
                      {records.map((rec, idx) => (
                        <HStack key={idx} gap="2">
                          <Input
                            className="mono"
                            size="sm"
                            minW="0"
                            placeholder={PLACEHOLDERS[rtype] || 'record content'}
                            value={rec.content}
                            onChange={(e) => {
                              const next = [...records];
                              next[idx] = { ...next[idx], content: e.target.value };
                              setRecords(next);
                            }}
                          />
                          <Button
                            type="button"
                            size="xs"
                            flexShrink={0}
                            variant={rec.disabled ? 'solid' : 'outline'}
                            colorPalette={rec.disabled ? 'orange' : 'gray'}
                            onClick={() => {
                              const next = [...records];
                              next[idx] = { ...next[idx], disabled: !next[idx].disabled };
                              setRecords(next);
                            }}
                          >
                            {rec.disabled ? '無効' : '有効'}
                          </Button>
                          {records.length > 1 && (
                            <Button
                              type="button"
                              size="xs"
                              flexShrink={0}
                              variant="ghost"
                              colorPalette="red"
                              onClick={() => setRecords((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              <Trash2 size={14} />
                            </Button>
                          )}
                        </HStack>
                      ))}
                    </VStack>
                  </Box>

                  <Field.Root>
                    <Field.Label fontSize="sm">コメント (任意)</Field.Label>
                    <Input
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="例: Production ingress VIP"
                    />
                  </Field.Root>
                </VStack>
              </Dialog.Body>
              <Dialog.Footer gap="2" flexShrink={0} flexWrap="wrap">
                <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                  キャンセル
                </Button>
                <Button
                  type="submit"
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
