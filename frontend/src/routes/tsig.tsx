import React, { useEffect, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { toast } from 'sonner';
import useSWR from 'swr';
import {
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
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, ApiError, TsigKey } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { toastOnError } from '../api/swr';
import { RefreshButton } from '../components/RefreshButton';

export const Route = createFileRoute('/tsig')({
  component: TsigPage,
});

function generateRandomBase64Secret(algorithm: string): string {
  const byteLen =
    algorithm === 'hmac-sha512'
      ? 64
      : algorithm === 'hmac-sha384'
        ? 48
        : algorithm === 'hmac-sha1'
          ? 20
          : 32;
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function TsigPage() {
  const { selectedServerId, session } = useAuth();
  const keysQ = useSWR<TsigKey[]>(
    selectedServerId ? `/servers/${selectedServerId}/tsigkeys` : null,
    toastOnError('TSIG 鍵の取得に失敗しました。', 'load-tsig')
  );
  const keys = keysQ.data ?? [];
  const loadKeys = () => keysQ.mutate();

  const [name, setName] = useState('');
  const [algorithm, setAlgorithm] = useState('hmac-sha256');
  const [secret, setSecret] = useState('');
  const [creating, setCreating] = useState(false);

  // Newly created TSIG key panel (displays generated Base64 secret immediately)
  const [createdKey, setCreatedKey] = useState<TsigKey | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Per-row revealed secrets fetched via GET /tsigkeys/{id}
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string>>({});
  const [visibleKeys, setVisibleKeys] = useState<Record<string, boolean>>({});
  const [revealingKeyId, setRevealingKeyId] = useState<string | null>(null);

  const canWrite = session?.user.role === 'admin' || session?.user.role === 'operator';

  const copyText = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 2000);
  };

  useEffect(() => {
    setCreatedKey(null);
    setRevealedSecrets({});
    setVisibleKeys({});
  }, [selectedServerId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const created = await apiFetch<TsigKey>(`/servers/${selectedServerId}/tsigkeys`, {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          algorithm,
          key: secret.trim() || undefined,
        }),
      });
      setCreatedKey(created);
      if (created.key) {
        const keyId = created.id || created.name;
        setRevealedSecrets((prev) => ({ ...prev, [keyId]: created.key! }));
        setVisibleKeys((prev) => ({ ...prev, [keyId]: true }));
      }
      toast.success(`TSIG 鍵 ${created.name} を作成しました。下のシークレット鍵を控えてください。`);
      setName('');
      setSecret('');
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'TSIG 鍵の作成に失敗しました。');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleReveal = async (k: TsigKey) => {
    const keyId = k.id || k.name;
    if (visibleKeys[keyId]) {
      setVisibleKeys((prev) => ({ ...prev, [keyId]: false }));
      return;
    }

    const cached = revealedSecrets[keyId] || k.key;
    if (cached) {
      setRevealedSecrets((prev) => ({ ...prev, [keyId]: cached }));
      setVisibleKeys((prev) => ({ ...prev, [keyId]: true }));
      return;
    }

    if (!selectedServerId) return;
    setRevealingKeyId(keyId);
    try {
      const detail = await apiFetch<TsigKey>(
        `/servers/${selectedServerId}/tsigkeys/${encodeURIComponent(keyId)}`
      );
      if (detail.key) {
        setRevealedSecrets((prev) => ({ ...prev, [keyId]: detail.key! }));
        setVisibleKeys((prev) => ({ ...prev, [keyId]: true }));
      } else {
        toast.error(`TSIG 鍵 ${k.name} のシークレットは PowerDNS API から取得できませんでした。`);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'TSIG 鍵のシークレット取得に失敗しました。');
    } finally {
      setRevealingKeyId(null);
    }
  };

  const handleDelete = async (k: TsigKey) => {
    const keyId = k.id || k.name;
    if (!window.confirm(`TSIG 鍵 ${k.name} を削除しますか？`)) return;
    try {
      await apiFetch(`/servers/${selectedServerId}/tsigkeys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
      });
      if (createdKey && (createdKey.id || createdKey.name) === keyId) {
        setCreatedKey(null);
      }
      toast.success(`TSIG 鍵 ${k.name} を削除しました。`);
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'TSIG 鍵の削除に失敗しました。');
    }
  };

  return (
    <VStack align="stretch" gap="7" w="full" minW="0">
      <Flex justify="space-between" align={{ base: 'stretch', sm: 'flex-end' }} direction={{ base: 'column', sm: 'row' }} gap="3" minW="0">
        <Box minW="0">
          <Heading as="h1" size={{ base: 'lg', md: 'xl' }} color="app.fg">
            TSIG 鍵管理
          </Heading>
          <Text fontSize="sm" color="app.fg.subtle" mt="0.5">
            AXFR / IXFR および DNS NOTIFY 認証用の PowerDNS TSIG 共有鍵を管理します
          </Text>
        </Box>
        <HStack gap="2" wrap="wrap">
          <RefreshButton onClick={() => void loadKeys()} loading={keysQ.isValidating} />
        </HStack>
      </Flex>

      <Separator borderColor="app.border" />

      {/* Newly Created / Generated TSIG Key Display */}
      {createdKey && (
        <Box
          id="created-tsig-key-panel"
          p="4"
          bg="app.bg.accent"
          border="1px solid {colors.app.border.accent}"
          borderLeft="4px solid {colors.app.accent}"
          borderRadius="6px"
          w="full"
          minW="0"
        >
          <Flex justify="space-between" align="flex-start" gap="3" mb="2.5">
            <Box minW="0">
              <HStack gap="2" wrap="wrap">
                <KeyRound size={15} color="var(--chakra-colors-app-accent)" />
                <Text fontSize="sm" fontWeight="700" color="app.fg">
                  TSIG 鍵を作成しました
                </Text>
                <Badge size="xs" colorPalette="teal" className="mono">
                  {createdKey.name}
                </Badge>
                <Badge size="xs" colorPalette="gray" className="mono">
                  {createdKey.algorithm}
                </Badge>
              </HStack>
              <Text fontSize="xs" color="app.fg.muted" mt="1">
                セカンダリサーバや <code className="mono">dig</code> の設定に使用する生成済み Base64 シークレット鍵です。
              </Text>
            </Box>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              color="app.fg.subtle"
              flexShrink={0}
              onClick={() => setCreatedKey(null)}
              aria-label="閉じる"
            >
              <X size={15} />
            </Button>
          </Flex>

          {createdKey.key ? (
            <VStack align="stretch" gap="2.5" minW="0">
              <Box
                id="created-tsig-secret-value"
                px="3"
                py="2.5"
                bg="app.bg"
                border="1px solid {colors.app.border.strong}"
                borderRadius="6px"
                className="mono"
                fontSize="sm"
                fontWeight="600"
                color="app.fg"
                wordBreak="break-all"
                userSelect="all"
              >
                {createdKey.key}
              </Box>
              <HStack gap="2" wrap="wrap">
                <Button
                  id="copy-created-tsig-secret-btn"
                  type="button"
                  size="xs"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  onClick={() => copyText('created-secret', createdKey.key!)}
                >
                  {copiedId === 'created-secret' ? (
                    <>
                      <Check size={13} /> コピーしました
                    </>
                  ) : (
                    <>
                      <Copy size={13} /> シークレットをコピー
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  bg="app.bg"
                  onClick={() =>
                    copyText(
                      'created-dig',
                      `${createdKey.algorithm}:${createdKey.name}:${createdKey.key}`
                    )
                  }
                >
                  {copiedId === 'created-dig' ? (
                    <>
                      <Check size={13} /> コピーしました
                    </>
                  ) : (
                    <>
                      <Copy size={13} /> dig -y 形式でコピー
                    </>
                  )}
                </Button>
              </HStack>
            </VStack>
          ) : (
            <Text fontSize="xs" color="app.warning">
              PowerDNS API からシークレット文字列が返されませんでした。一覧の「表示」ボタンから個別取得を試してください。
            </Text>
          )}
        </Box>
      )}

      {canWrite && selectedServerId && (
        <Box minW="0" w="full">
          <Heading as="h2" size="sm" mb="3" color="app.fg.secondary">
            新規 TSIG 鍵作成
          </Heading>
          <form onSubmit={handleCreate}>
            <Grid
              templateColumns={{ base: 'minmax(0, 1fr)', md: '1.3fr 1fr 2.2fr auto' }}
              gap="3"
              alignItems="end"
              w="full"
            >
              <Field.Root required minW="0">
                <Field.Label fontSize="xs">鍵名 (FQDN)</Field.Label>
                <Input
                  id="tsig-name-input"
                  className="mono"
                  size="sm"
                  placeholder="secondary-sync-key."
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field.Root>
              <Field.Root minW="0">
                <Field.Label fontSize="xs">アルゴリズム</Field.Label>
                <select
                  id="tsig-algorithm-select"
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
              <Field.Root minW="0">
                <Flex justify="space-between" align="center" w="full" mb="1" wrap="wrap" gap="1">
                  <Field.Label fontSize="xs" mb="0">
                    Base64 シークレット (空欄で自動生成)
                  </Field.Label>
                  <Button
                    id="tsig-generate-secret-btn"
                    type="button"
                    size="2xs"
                    variant="ghost"
                    color="app.accent"
                    onClick={() => setSecret(generateRandomBase64Secret(algorithm))}
                  >
                    <Sparkles size={12} /> ランダム生成
                  </Button>
                </Flex>
                <Input
                  id="tsig-secret-input"
                  className="mono"
                  size="sm"
                  placeholder="空欄のまま作成しても生成鍵を表示します"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </Field.Root>
              <Button
                id="tsig-create-submit"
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

      <Separator borderColor="app.border" />

      <Box overflowX="auto" w="full" maxW="100%">
        {keysQ.isLoading ? (
          <Spinner size="sm" color="app.accent" />
        ) : (
          <Table.Root size="sm" minW="600px">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>鍵名</Table.ColumnHeader>
                <Table.ColumnHeader w="140px">アルゴリズム</Table.ColumnHeader>
                <Table.ColumnHeader>シークレット (Base64)</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right" w="180px">
                  操作
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {keys.map((k) => {
                const keyId = k.id || k.name;
                const resolvedSecret = revealedSecrets[keyId] || k.key || '';
                const isVisible = Boolean(visibleKeys[keyId]) && Boolean(resolvedSecret);
                return (
                  <Table.Row key={keyId} _hover={{ bg: 'app.bg.subtle' }}>
                    <Table.Cell className="mono" fontWeight="600" fontSize="xs">
                      <HStack gap="1.5">
                        <KeyRound size={14} color="var(--chakra-colors-app-accent)" />
                        <Text>{k.name}</Text>
                      </HStack>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge size="xs" colorPalette="teal" className="mono">
                        {k.algorithm}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell className="mono" fontSize="xs" color="app.fg.muted" wordBreak="break-all">
                      {isVisible
                        ? resolvedSecret
                        : resolvedSecret
                          ? `${resolvedSecret.slice(0, 12)}••••••••`
                          : '(非表示 — 表示ボタンで取得)'}
                    </Table.Cell>
                    <Table.Cell textAlign="right">
                      <HStack justify="flex-end" gap="1">
                        {canWrite && (
                          <Button
                            size="xs"
                            variant="ghost"
                            loading={revealingKeyId === keyId}
                            onClick={() => void handleToggleReveal(k)}
                            title={isVisible ? 'シークレットを隠す' : 'シークレットを表示'}
                          >
                            {isVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                            {isVisible ? '隠す' : '表示'}
                          </Button>
                        )}
                        {resolvedSecret && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => void copyText(`row-${keyId}`, resolvedSecret)}
                          >
                            {copiedId === `row-${keyId}` ? (
                              <>
                                <Check size={13} /> コピー済
                              </>
                            ) : (
                              <>
                                <Copy size={13} /> コピー
                              </>
                            )}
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
                );
              })}
              {keys.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={4} textAlign="center" py="6" color="app.fg.subtle">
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
