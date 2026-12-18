import React, { useRef, useState } from 'react';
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
import { Eye, FileText, Upload } from 'lucide-react';
import {
  apiFetch,
  ApiError,
  ParsedZoneFile,
  ZoneBindImportResponse,
} from '../api/client';

interface Props {
  open: boolean;
  serverId: string;
  /** When provided, imports records into this existing zone; otherwise creates a new zone from the file. */
  existingZoneName?: string;
  onClose: () => void;
  onImported: (res: ZoneBindImportResponse) => Promise<void> | void;
}

export function ZoneFileImportModal({
  open,
  serverId,
  existingZoneName,
  onClose,
  onImported,
}: Props) {
  const isExisting = Boolean(existingZoneName);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [zoneNameOverride, setZoneNameOverride] = useState('');
  const [kind, setKind] = useState<'Master' | 'Native'>('Master');
  const [soaEditApi, setSoaEditApi] = useState('DEFAULT');
  const [account, setAccount] = useState('');

  // Existing-zone import options
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [includeSoa, setIncludeSoa] = useState(false);

  const [preview, setPreview] = useState<ParsedZoneFile | null>(null);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetAndClose = () => {
    setFileName(null);
    setContent('');
    setZoneNameOverride('');
    setPreview(null);
    setError(null);
    onClose();
  };

  const runPreview = async (text: string, originHint?: string) => {
    if (!text.trim()) {
      setPreview(null);
      return;
    }
    setParsing(true);
    setError(null);
    try {
      const parsed = await apiFetch<ParsedZoneFile>('/zones/parse-bind', {
        method: 'POST',
        body: JSON.stringify({
          content: text,
          zone_name: existingZoneName || originHint?.trim() || undefined,
        }),
      });
      setPreview(parsed);
    } catch (err) {
      setPreview(null);
      setError(err instanceof ApiError ? err.message : 'ゾーンファイルの解析に失敗しました。');
    } finally {
      setParsing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    setContent(text);
    // Infer fallback zone name from filename like `example.com.zone` if no override given
    const guessed = file.name.replace(/\.(zone|db|txt|bind)$/i, '');
    await runPreview(text, zoneNameOverride || (guessed.includes('.') ? guessed : undefined));
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) {
      setError('ゾーンファイルを選択するか、内容を貼り付けてください。');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      let res: ZoneBindImportResponse;
      if (isExisting && existingZoneName) {
        res = await apiFetch<ZoneBindImportResponse>(
          `/servers/${serverId}/zones/${encodeURIComponent(existingZoneName)}/import-bind`,
          {
            method: 'POST',
            body: JSON.stringify({
              content,
              mode: importMode,
              include_soa: includeSoa,
            }),
          }
        );
      } else {
        res = await apiFetch<ZoneBindImportResponse>(
          `/servers/${serverId}/zones/import-bind`,
          {
            method: 'POST',
            body: JSON.stringify({
              content,
              zone_name: zoneNameOverride.trim() || undefined,
              kind,
              soa_edit_api: soaEditApi,
              account: account.trim() || undefined,
            }),
          }
        );
      }
      await onImported(res);
      resetAndClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'インポートに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(d) => {
        if (!d.open) resetAndClose();
      }}
      placement="center"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop bg="blackAlpha.500" backdropFilter="blur(2px)" />
        <Dialog.Positioner>
          <Dialog.Content bg="white" borderRadius="xl" boxShadow="xl" maxW="760px" w="95vw">
            <form onSubmit={handleSubmit}>
              <Dialog.Header borderBottom="1px solid #E2E8F0">
                <Dialog.Title display="flex" alignItems="center" gap="2" fontSize="lg">
                  <FileText size={18} color="#0F766E" />
                  {isExisting
                    ? `ゾーンファイル取込 (${existingZoneName})`
                    : 'BIND ゾーンファイルから新規ゾーン追加'}
                </Dialog.Title>
              </Dialog.Header>

              <Dialog.Body py="5">
                <VStack align="stretch" gap="5">
                  {error && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title>{error}</Alert.Title>
                    </Alert.Root>
                  )}

                  {/* File Picker Row */}
                  <Flex
                    justify="space-between"
                    align="center"
                    wrap="wrap"
                    gap="3"
                    pb="3"
                    borderBottom="1px solid #E2E8F0"
                  >
                    <Box>
                      <Text fontSize="sm" fontWeight="600" color="#0F172A">
                        BIND マスターゾーンファイル (.zone / .db / .txt)
                      </Text>
                      <Text fontSize="xs" color="#64748B">
                        ファイルを選択するか、下のテキストエリアへ直接貼り付けてください（$ORIGIN / $TTL / 複数行 SOA に対応）
                      </Text>
                    </Box>
                    <HStack gap="2">
                      <input
                        ref={fileInputRef}
                        id="zonefile-upload-input"
                        type="file"
                        accept=".zone,.db,.txt,.bind,text/plain"
                        style={{ display: 'none' }}
                        onChange={handleFileChange}
                      />
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={14} /> ファイルを選択
                      </Button>
                      {fileName && (
                        <Badge size="xs" colorPalette="teal" className="mono">
                          {fileName}
                        </Badge>
                      )}
                    </HStack>
                  </Flex>

                  <Field.Root required>
                    <Flex justify="space-between" align="center" w="100%" mb="1">
                      <Field.Label fontSize="xs" mb="0">
                        ゾーンファイル内容
                      </Field.Label>
                      <Button
                        id="zonefile-preview-btn"
                        size="xs"
                        variant="ghost"
                        color="#0F766E"
                        loading={parsing}
                        onClick={() => void runPreview(content, zoneNameOverride)}
                        disabled={!content.trim()}
                      >
                        <Eye size={13} /> 解析プレビュー
                      </Button>
                    </Flex>
                    <Textarea
                      id="zonefile-content-textarea"
                      className="mono"
                      fontSize="xs"
                      rows={9}
                      bg="#F8FAFC"
                      placeholder={
                        '$ORIGIN sample.example.\n$TTL 3600\n@ IN SOA ns1.sample.example. hostmaster.sample.example. 2026121801 10800 3600 604800 300\n@ IN NS ns1.sample.example.\nwww IN A 192.0.2.80'
                      }
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                    />
                  </Field.Root>

                  {/* Options: New Zone vs Existing Zone */}
                  {!isExisting ? (
                    <Grid templateColumns={{ base: '1fr', md: '1.5fr 1fr 1fr 1fr' }} gap="3">
                      <Field.Root>
                        <Field.Label fontSize="xs">ゾーン名 ($ORIGIN 未記載時)</Field.Label>
                        <Input
                          id="zonefile-origin-input"
                          size="sm"
                          className="mono"
                          placeholder={preview?.origin || '自動検出'}
                          value={zoneNameOverride}
                          onChange={(e) => setZoneNameOverride(e.target.value)}
                        />
                      </Field.Root>

                      <Field.Root>
                        <Field.Label fontSize="xs">種別 (Kind)</Field.Label>
                        <select
                          className="select-native"
                          style={{ height: '32px', fontSize: '13px' }}
                          value={kind}
                          onChange={(e) => setKind(e.target.value as 'Master' | 'Native')}
                        >
                          <option value="Master">Master</option>
                          <option value="Native">Native</option>
                        </select>
                      </Field.Root>

                      <Field.Root>
                        <Field.Label fontSize="xs">SOA-EDIT-API</Field.Label>
                        <select
                          className="select-native mono"
                          style={{ height: '32px', fontSize: '13px' }}
                          value={soaEditApi}
                          onChange={(e) => setSoaEditApi(e.target.value)}
                        >
                          <option value="DEFAULT">DEFAULT</option>
                          <option value="INCREASE">INCREASE</option>
                          <option value="EPOCH">EPOCH</option>
                          <option value="OFF">OFF</option>
                        </select>
                      </Field.Root>

                      <Field.Root>
                        <Field.Label fontSize="xs">アカウント (任意)</Field.Label>
                        <Input
                          size="sm"
                          placeholder="infra-team"
                          value={account}
                          onChange={(e) => setAccount(e.target.value)}
                        />
                      </Field.Root>
                    </Grid>
                  ) : (
                    <VStack align="stretch" gap="3">
                      <HStack gap="4" wrap="wrap">
                        <Field.Root maxW="340px">
                          <Field.Label fontSize="xs">取り込み方式</Field.Label>
                          <select
                            id="zonefile-import-mode"
                            className="select-native"
                            style={{ height: '34px', fontSize: '13px' }}
                            value={importMode}
                            onChange={(e) =>
                              setImportMode(e.target.value as 'merge' | 'replace')
                            }
                          >
                            <option value="merge">
                              マージ（ファイル内の RRset のみ追加・上書き）
                            </option>
                            <option value="replace">
                              完全置換（ファイルにない既存レコードを削除・要再認証）
                            </option>
                          </select>
                        </Field.Root>

                        <HStack gap="2" pt="5">
                          <input
                            id="zonefile-include-soa"
                            type="checkbox"
                            checked={includeSoa}
                            onChange={(e) => setIncludeSoa(e.target.checked)}
                          />
                          <label
                            htmlFor="zonefile-include-soa"
                            style={{ fontSize: '13px', color: '#475569' }}
                          >
                            SOA レコードも上書きする
                          </label>
                        </HStack>
                      </HStack>
                    </VStack>
                  )}

                  {/* Parsed Preview Section */}
                  {preview && (
                    <Box pt="2">
                      <Separator borderColor="#E2E8F0" mb="3" />
                      <HStack gap="2" mb="2.5" wrap="wrap">
                        <Text fontSize="xs" fontWeight="600" color="#0F172A">
                          解析プレビュー:
                        </Text>
                        <Badge size="xs" colorPalette="teal" className="mono">
                          $ORIGIN {preview.origin}
                        </Badge>
                        <Badge size="xs" colorPalette="blue">
                          {preview.rrsets.length} RRsets / {preview.record_count} records
                        </Badge>
                        {preview.soa_serial && (
                          <Badge size="xs" colorPalette="gray" className="mono">
                            SOA {preview.soa_serial}
                          </Badge>
                        )}
                      </HStack>

                      {preview.warnings.length > 0 && (
                        <Alert.Root status="warning" size="sm" mb="2.5">
                          <Alert.Indicator />
                          <Alert.Title>{preview.warnings.join(' / ')}</Alert.Title>
                        </Alert.Root>
                      )}

                      <Box
                        maxH="200px"
                        overflowY="auto"
                        borderTop="1px solid #E2E8F0"
                        borderBottom="1px solid #E2E8F0"
                      >
                        <Table.Root size="sm">
                          <Table.Header>
                            <Table.Row>
                              <Table.ColumnHeader>Name</Table.ColumnHeader>
                              <Table.ColumnHeader>Type</Table.ColumnHeader>
                              <Table.ColumnHeader>TTL</Table.ColumnHeader>
                              <Table.ColumnHeader>RDATA</Table.ColumnHeader>
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {preview.rrsets.map((rr, idx) => (
                              <Table.Row key={`${rr.name}-${rr.type}-${idx}`}>
                                <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                                  {rr.name}
                                </Table.Cell>
                                <Table.Cell>
                                  <Badge size="xs" className="mono" colorPalette="teal">
                                    {rr.type}
                                  </Badge>
                                </Table.Cell>
                                <Table.Cell className="mono" fontSize="xs" color="#64748B">
                                  {rr.ttl ?? '—'}
                                </Table.Cell>
                                <Table.Cell className="mono" fontSize="xs" wordBreak="break-all">
                                  {rr.records.map((r) => r.content).join(', ')}
                                </Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table.Root>
                      </Box>
                    </Box>
                  )}
                </VStack>
              </Dialog.Body>

              <Dialog.Footer borderTop="1px solid #E2E8F0" gap="2">
                <Button variant="outline" size="sm" onClick={resetAndClose} disabled={submitting}>
                  キャンセル
                </Button>
                <Button
                  id="zonefile-import-submit"
                  type="submit"
                  size="sm"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={submitting}
                  disabled={!content.trim()}
                >
                  <Upload size={14} />{' '}
                  {isExisting ? 'レコードを取り込む' : 'ゾーンを作成してインポート'}
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
