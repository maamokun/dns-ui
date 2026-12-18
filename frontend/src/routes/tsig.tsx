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
  Text,
  VStack,
} from '@chakra-ui/react';
import { Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch, ApiError, TsigKey } from '../api/client';
import { useAuth } from '../context/AuthContext';

export const Route = createFileRoute('/tsig')({
  component: TsigPage,
});

function TsigPage() {
  const { selectedServerId, session } = useAuth();
  const [keys, setKeys] = useState<TsigKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [algorithm, setAlgorithm] = useState('hmac-sha256');
  const [secret, setSecret] = useState('');
  const [creating, setCreating] = useState(false);

  const canWrite = session?.user.role === 'admin' || session?.user.role === 'operator';

  const loadKeys = useCallback(async () => {
    if (!selectedServerId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<TsigKey[]>(`/servers/${selectedServerId}/tsigkeys`);
      setKeys(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'TSIG 鍵の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [selectedServerId]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const created = await apiFetch<TsigKey>(`/servers/${selectedServerId}/tsigkeys`, {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          algorithm,
          key: secret.trim() || undefined,
        }),
      });
      setNotice(`TSIG 鍵 ${created.name} を作成しました。`);
      setName('');
      setSecret('');
      await loadKeys();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'TSIG 鍵の作成に失敗しました。');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (k: TsigKey) => {
    const keyId = k.id || k.name;
    if (!window.confirm(`TSIG 鍵 ${k.name} を削除しますか？`)) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/servers/${selectedServerId}/tsigkeys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
      });
      setNotice(`TSIG 鍵 ${k.name} を削除しました。`);
      await loadKeys();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'TSIG 鍵の削除に失敗しました。');
    }
  };

  return (
    <VStack align="stretch" gap="7">
      <Flex justify="space-between" align="flex-end">
        <Box>
          <Heading as="h1" size="xl" color="#0F172A">
            TSIG 鍵管理
          </Heading>
          <Text fontSize="sm" color="#64748B" mt="0.5">
            AXFR / IXFR および DNS NOTIFY 認証用の PowerDNS TSIG 共有鍵を管理します
          </Text>
        </Box>
        <Button variant="ghost" size="sm" onClick={loadKeys} loading={loading}>
          <RefreshCw size={14} /> 更新
        </Button>
      </Flex>

      <Separator borderColor="#E2E8F0" />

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

      {canWrite && selectedServerId && (
        <Box>
          <Heading as="h2" size="sm" mb="3" color="#334155">
            新規 TSIG 鍵作成
          </Heading>
          <form onSubmit={handleCreate}>
            <Grid templateColumns={{ base: '1fr', md: '1.5fr 1fr 2fr auto' }} gap="3" alignItems="end">
              <Field.Root required>
                <Field.Label fontSize="xs">鍵名 (FQDN)</Field.Label>
                <Input
                  className="mono"
                  size="sm"
                  placeholder="secondary-sync-key."
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field.Root>
              <Field.Root>
                <Field.Label fontSize="xs">アルゴリズム</Field.Label>
                <select
                  className="select-native mono"
                  style={{ height: '32px', fontSize: '13px' }}
                  value={algorithm}
                  onChange={(e) => setAlgorithm(e.target.value)}
                >
                  <option value="hmac-sha256">hmac-sha256</option>
                  <option value="hmac-sha384">hmac-sha384</option>
                  <option value="hmac-sha512">hmac-sha512</option>
                  <option value="hmac-sha1">hmac-sha1</option>
                </select>
              </Field.Root>
              <Field.Root>
                <Field.Label fontSize="xs">Base64 シークレット (空欄で自動生成)</Field.Label>
                <Input
                  className="mono"
                  size="sm"
                  placeholder="自動生成する場合は空欄"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </Field.Root>
              <Button
                type="submit"
                size="sm"
                bg="#0F766E"
                color="white"
                _hover={{ bg: '#115E59' }}
                loading={creating}
              >
                <Plus size={14} /> 作成
              </Button>
            </Grid>
          </form>
        </Box>
      )}

      <Separator borderColor="#E2E8F0" />

      <Box overflowX="auto">
        {loading ? (
          <Spinner size="sm" color="#0F766E" />
        ) : (
          <Table.Root size="sm" minW="540px">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>鍵名</Table.ColumnHeader>
                <Table.ColumnHeader>アルゴリズム</Table.ColumnHeader>
                <Table.ColumnHeader>シークレット (Base64)</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {keys.map((k) => (
                <Table.Row key={k.name} _hover={{ bg: '#F8FAFC' }}>
                  <Table.Cell className="mono" fontWeight="600" fontSize="xs">
                    <HStack gap="1.5">
                      <KeyRound size={14} color="#0F766E" />
                      <Text>{k.name}</Text>
                    </HStack>
                  </Table.Cell>
                  <Table.Cell>
                    <Badge size="xs" colorPalette="teal" className="mono">
                      {k.algorithm}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell className="mono" fontSize="xs" color="#475569">
                    {k.key ? `${k.key.slice(0, 12)}••••••••` : '(hidden)'}
                  </Table.Cell>
                  <Table.Cell textAlign="right">
                    <HStack justify="flex-end" gap="1.5">
                      {k.key && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => navigator.clipboard.writeText(k.key!)}
                        >
                          <Copy size={13} /> コピー
                        </Button>
                      )}
                      {canWrite && (
                        <Button
                          size="xs"
                          variant="ghost"
                          colorPalette="red"
                          onClick={() => handleDelete(k)}
                        >
                          <Trash2 size={13} />
                        </Button>
                      )}
                    </HStack>
                  </Table.Cell>
                </Table.Row>
              ))}
              {keys.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={4} textAlign="center" py="6" color="#64748B">
                    登録された TSIG 鍵がありません。
                  </Table.Cell>
                </Table.Row>
              )}
            </Table.Body>
          </Table.Root>
        )}
      </Box>
    </VStack>
  );
}
