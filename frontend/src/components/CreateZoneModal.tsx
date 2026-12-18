import React, { useState } from 'react';
import { Alert, Button, Dialog, Field, Grid, Input, Portal, VStack } from '@chakra-ui/react';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    kind: string;
    nameservers: string[];
    masters: string[];
    soa_edit_api: string;
    account?: string;
  }) => Promise<void>;
}

export function CreateZoneModal({ open, onClose, onCreate }: Props) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('Master');
  const [nameservers, setNameservers] = useState('ns1.example.net., ns2.example.net.');
  const [masters, setMasters] = useState('');
  const [soaEditApi, setSoaEditApi] = useState('DEFAULT');
  const [account, setAccount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('ゾーン名を入力してください。');
      return;
    }
    const nsList = nameservers
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const masterList = masters
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (kind === 'Slave' && masterList.length === 0) {
      setError('Slave ゾーンではプライマリ (masters) の IP を指定してください。');
      return;
    }

    setSaving(true);
    try {
      await onCreate({
        name: name.trim(),
        kind,
        nameservers: kind === 'Slave' ? [] : nsList,
        masters: kind === 'Slave' ? masterList : [],
        soa_edit_api: soaEditApi,
        account: account.trim() || undefined,
      });
      setName('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ゾーン作成に失敗しました。');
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
            bg="app.bg"
            borderRadius="xl"
            boxShadow="xl"
            maxW="520px"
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
                <Dialog.Title fontSize="lg">新規ゾーン作成</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body flex="1" minH="0" overflowY="auto">
                <VStack align="stretch" gap="4">
                  {error && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title>{error}</Alert.Title>
                    </Alert.Root>
                  )}

                  <Field.Root required>
                    <Field.Label fontSize="sm">ゾーン名 (FQDN)</Field.Label>
                    <Input
                      id="new-zone-name"
                      className="mono"
                      placeholder="service.example.com."
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </Field.Root>

                  <Grid templateColumns={{ base: 'minmax(0, 1fr)', sm: '1fr 1fr' }} gap="3" w="full">
                    <Field.Root minW="0">
                      <Field.Label fontSize="sm">ゾーン種別 (Kind)</Field.Label>
                      <select
                        id="new-zone-kind"
                        className="select-native"
                        value={kind}
                        onChange={(e) => setKind(e.target.value)}
                      >
                        <option value="Master">Master (Primary — AXFR 配信・NOTIFY)</option>
                        <option value="Native">Native (DB レプリケーション)</option>
                        <option value="Slave">Slave (Secondary — AXFR/IXFR 受信)</option>
                      </select>
                    </Field.Root>

                    <Field.Root minW="0">
                      <Field.Label fontSize="sm">SOA-EDIT-API</Field.Label>
                      <select
                        className="select-native mono"
                        value={soaEditApi}
                        onChange={(e) => setSoaEditApi(e.target.value)}
                      >
                        <option value="DEFAULT">DEFAULT</option>
                        <option value="INCREASE">INCREASE</option>
                        <option value="EPOCH">EPOCH</option>
                        <option value="OFF">OFF</option>
                      </select>
                    </Field.Root>
                  </Grid>

                  {kind === 'Slave' ? (
                    <Field.Root required>
                      <Field.Label fontSize="sm">プライマリ IP (カンマ区切り)</Field.Label>
                      <Input
                        className="mono"
                        placeholder="192.0.2.10, 192.0.2.11:5300"
                        value={masters}
                        onChange={(e) => setMasters(e.target.value)}
                      />
                    </Field.Root>
                  ) : (
                    <Field.Root>
                      <Field.Label fontSize="sm">初期 NS レコード (カンマ区切り)</Field.Label>
                      <Input
                        className="mono"
                        value={nameservers}
                        onChange={(e) => setNameservers(e.target.value)}
                      />
                    </Field.Root>
                  )}

                  <Field.Root>
                    <Field.Label fontSize="sm">アカウント / チームタグ (任意)</Field.Label>
                    <Input
                      placeholder="infra-team"
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                    />
                  </Field.Root>
                </VStack>
              </Dialog.Body>
              <Dialog.Footer gap="2" flexShrink={0} flexWrap="wrap">
                <Button variant="outline" onClick={onClose} disabled={saving}>
                  キャンセル
                </Button>
                <Button
                  type="submit"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={saving}
                >
                  ゾーン作成
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
