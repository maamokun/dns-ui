import React, { useMemo, useRef, useState } from 'react';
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
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  FileText,
  Search,
  Upload,
  X,
} from 'lucide-react';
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

const LARGE_TEXT_CHARS = 150_000;
const LARGE_TEXT_LINES = 1_500;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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

  const [activeStep, setActiveStep] = useState<'input' | 'preview'>('input');
  const [dragging, setDragging] = useState(false);

  const [fileName, setFileName] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [showLargeEditor, setShowLargeEditor] = useState(false);

  const [zoneNameOverride, setZoneNameOverride] = useState('');
  const [kind, setKind] = useState<'Master' | 'Native'>('Master');
  const [soaEditApi, setSoaEditApi] = useState('DEFAULT');
  const [account, setAccount] = useState('');

  // Existing-zone import options
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [includeSoa, setIncludeSoa] = useState(false);

  // Parsed preview & filtering / pagination for large zones
  const [preview, setPreview] = useState<ParsedZoneFile | null>(null);
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewType, setPreviewType] = useState('ALL');
  const [previewPage, setPreviewPage] = useState(1);
  const [previewPageSize, setPreviewPageSize] = useState(50);
  const [warningsExpanded, setWarningsExpanded] = useState(false);
  const [expandedRrKeys, setExpandedRrKeys] = useState<Record<string, boolean>>({});

  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const contentStats = useMemo(() => {
    if (!content) return { lines: 0, bytes: 0, isLarge: false };
    let lines = 1;
    for (let i = 0; i < content.length; i++) {
      if (content.charCodeAt(i) === 10) lines++;
    }
    const bytes = new TextEncoder().encode(content).length;
    const isLarge = content.length > LARGE_TEXT_CHARS || lines > LARGE_TEXT_LINES;
    return { lines, bytes, isLarge };
  }, [content]);

  const headSnippet = useMemo(() => {
    if (!contentStats.isLarge) return '';
    return content.split('\n').slice(0, 15).join('\n');
  }, [content, contentStats.isLarge]);

  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!preview) return [] as Array<[string, number]>;
    for (const rr of preview.rrsets) {
      counts.set(rr.type, (counts.get(rr.type) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [preview]);

  const filteredPreviewRRSets = useMemo(() => {
    if (!preview) return [];
    const q = previewSearch.trim().toLowerCase();
    return preview.rrsets.filter((rr) => {
      if (previewType !== 'ALL' && rr.type !== previewType) return false;
      if (q) {
        const hitName = rr.name.toLowerCase().includes(q);
        const hitType = rr.type.toLowerCase().includes(q);
        const hitVal = rr.records.some((r) => r.content.toLowerCase().includes(q));
        if (!hitName && !hitType && !hitVal) return false;
      }
      return true;
    });
  }, [preview, previewSearch, previewType]);

  const totalPreviewPages = Math.max(1, Math.ceil(filteredPreviewRRSets.length / previewPageSize));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const pagedPreviewRRSets = useMemo(() => {
    const start = (safePreviewPage - 1) * previewPageSize;
    return filteredPreviewRRSets.slice(start, start + previewPageSize);
  }, [filteredPreviewRRSets, safePreviewPage, previewPageSize]);

  const resetAndClose = () => {
    setActiveStep('input');
    setDragging(false);
    setFileName(null);
    setContent('');
    setShowLargeEditor(false);
    setZoneNameOverride('');
    setPreview(null);
    setPreviewSearch('');
    setPreviewType('ALL');
    setPreviewPage(1);
    setWarningsExpanded(false);
    setExpandedRrKeys({});
    setError(null);
    onClose();
  };

  const runPreview = async (text: string, originHint?: string, switchToPreview = true) => {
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
      setPreviewSearch('');
      setPreviewType('ALL');
      setPreviewPage(1);
      setExpandedRrKeys({});
      setWarningsExpanded(parsed.warnings.length > 0 && parsed.warnings.length <= 3);
      if (switchToPreview) {
        setActiveStep('preview');
      }
    } catch (err) {
      setPreview(null);
      setError(err instanceof ApiError ? err.message : 'ゾーンファイルの解析に失敗しました。');
    } finally {
      setParsing(false);
    }
  };

  const loadFile = async (file: File) => {
    setFileName(file.name);
    setShowLargeEditor(false);
    const text = await file.text();
    setContent(text);
    const guessed = file.name.replace(/\.(zone|db|txt|bind)$/i, '');
    const hint = zoneNameOverride || (guessed.includes('.') ? guessed : undefined);
    if (!isExisting && !zoneNameOverride && guessed.includes('.')) {
      setZoneNameOverride(guessed);
    }
    await runPreview(text, hint, true);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadFile(file);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await loadFile(file);
    }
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
        <Dialog.Positioner p={{ base: '2', sm: '4' }}>
          <Dialog.Content
            bg="app.bg"
            borderRadius="xl"
            boxShadow="xl"
            maxW="980px"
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
              {/* Fixed Header + Step Switcher */}
              <Dialog.Header
                borderBottom="1px solid {colors.app.border}"
                flexShrink={0}
                pb="3"
                display="block"
              >
                <Flex justify="space-between" align="center" gap="3" wrap="wrap">
                  <Dialog.Title display="flex" alignItems="center" gap="2" fontSize="lg">
                    <FileText size={18} color="var(--chakra-colors-app-accent)" />
                    {isExisting
                      ? `ゾーンファイル取込 (${existingZoneName})`
                      : 'BIND ゾーンファイルから新規ゾーン追加'}
                  </Dialog.Title>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    color="app.fg.subtle"
                    onClick={resetAndClose}
                    aria-label="閉じる"
                  >
                    <X size={16} />
                  </Button>
                </Flex>

                {/* Two-step switcher: keeps source editing and large preview cleanly separated */}
                <HStack gap="2" mt="3" wrap="wrap">
                  <Button
                    id="zonefile-step-input-btn"
                    type="button"
                    size="xs"
                    variant={activeStep === 'input' ? 'solid' : 'outline'}
                    bg={activeStep === 'input' ? '#0F766E' : undefined}
                    color={activeStep === 'input' ? 'white' : 'app.fg.secondary'}
                    onClick={() => setActiveStep('input')}
                  >
                    1. ソース入力
                    {contentStats.lines > 0 && (
                      <Badge size="xs" ml="1" colorPalette={activeStep === 'input' ? 'teal' : 'gray'}>
                        {contentStats.lines.toLocaleString()} 行
                      </Badge>
                    )}
                  </Button>
                  <Button
                    id="zonefile-step-preview-btn"
                    type="button"
                    size="xs"
                    variant={activeStep === 'preview' ? 'solid' : 'outline'}
                    bg={activeStep === 'preview' ? '#0F766E' : undefined}
                    color={activeStep === 'preview' ? 'white' : 'app.fg.secondary'}
                    disabled={!preview && !content.trim()}
                    loading={parsing && activeStep === 'input'}
                    onClick={() => {
                      if (preview) {
                        setActiveStep('preview');
                      } else if (content.trim()) {
                        void runPreview(content, zoneNameOverride, true);
                      }
                    }}
                  >
                    2. プレビュー・取込設定
                    {preview && (
                      <Badge size="xs" ml="1" colorPalette={activeStep === 'preview' ? 'teal' : 'blue'}>
                        {preview.rrsets.length.toLocaleString()} RRsets
                      </Badge>
                    )}
                  </Button>
                </HStack>
              </Dialog.Header>

              {/* Scrollable Body */}
              <Dialog.Body py="4" flex="1" minH="0" overflowY="auto">
                <VStack align="stretch" gap="4">
                  {error && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title>{error}</Alert.Title>
                    </Alert.Root>
                  )}

                  {activeStep === 'input' ? (
                    <>
                      {/* Drag & Drop + File Picker */}
                      <Box
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragging(true);
                        }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={handleDrop}
                        p="4"
                        borderRadius="8px"
                        border="1.5px dashed"
                        borderColor={dragging ? 'app.accent' : 'app.border.strong'}
                        bg={dragging ? 'app.bg.accent' : 'app.bg.subtle'}
                        transition="all 0.15s ease"
                      >
                        <Flex
                          justify="space-between"
                          align={{ base: 'stretch', sm: 'center' }}
                          direction={{ base: 'column', sm: 'row' }}
                          gap="3"
                        >
                          <Box>
                            <Text fontSize="sm" fontWeight="600" color="app.fg">
                              BIND マスターゾーンファイル (.zone / .db / .txt) を選択またはドロップ
                            </Text>
                            <Text fontSize="xs" color="app.fg.subtle" mt="0.5">
                              $ORIGIN / $TTL / 複数行 SOA に対応。読み込み後、自動で解析プレビューへ移動します。
                            </Text>
                          </Box>
                          <HStack gap="2" flexShrink={0}>
                            <input
                              ref={fileInputRef}
                              id="zonefile-upload-input"
                              type="file"
                              accept=".zone,.db,.txt,.bind,text/plain"
                              style={{ display: 'none' }}
                              onChange={handleFileChange}
                            />
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              bg="app.bg"
                              onClick={() => fileInputRef.current?.click()}
                            >
                              <Upload size={14} /> ファイルを選択
                            </Button>
                            {content && (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                colorPalette="red"
                                onClick={() => {
                                  setFileName(null);
                                  setContent('');
                                  setPreview(null);
                                  setShowLargeEditor(false);
                                }}
                              >
                                クリア
                              </Button>
                            )}
                          </HStack>
                        </Flex>

                        {(fileName || contentStats.bytes > 0) && (
                          <HStack gap="2" mt="2.5" wrap="wrap">
                            {fileName && (
                              <Badge size="xs" colorPalette="teal" className="mono">
                                {fileName}
                              </Badge>
                            )}
                            <Badge size="xs" colorPalette="gray" className="mono">
                              {contentStats.lines.toLocaleString()} 行 / {formatBytes(contentStats.bytes)}
                            </Badge>
                            {contentStats.isLarge && (
                              <Badge size="xs" colorPalette="orange">
                                大容量ファイル（軽量表示モード）
                              </Badge>
                            )}
                          </HStack>
                        )}
                      </Box>

                      {!isExisting && (
                        <Field.Root maxW="420px">
                          <Field.Label fontSize="xs">
                            ゾーン名 ($ORIGIN がファイル内に無い場合に使用)
                          </Field.Label>
                          <Input
                            id="zonefile-origin-input"
                            size="sm"
                            className="mono"
                            placeholder={preview?.origin || '例: example.com. (省略時は自動検出)'}
                            value={zoneNameOverride}
                            onChange={(e) => setZoneNameOverride(e.target.value)}
                          />
                        </Field.Root>
                      )}

                      {/* Source Content: Collapsible for huge files so browser never freezes */}
                      <Field.Root required>
                        <Flex justify="space-between" align="center" w="100%" mb="1" wrap="wrap" gap="2">
                          <Field.Label fontSize="xs" mb="0">
                            ゾーンファイル内容
                          </Field.Label>
                          <HStack gap="2">
                            {contentStats.isLarge && (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                onClick={() => setShowLargeEditor((v) => !v)}
                              >
                                {showLargeEditor ? 'テキスト編集を折りたたむ' : 'テキストを直接編集する'}
                              </Button>
                            )}
                            <Button
                              id="zonefile-preview-btn"
                              type="button"
                              size="xs"
                              bg="#0F766E"
                              color="white"
                              _hover={{ bg: '#115E59' }}
                              loading={parsing}
                              onClick={() => void runPreview(content, zoneNameOverride, true)}
                              disabled={!content.trim()}
                            >
                              <Eye size={13} /> 解析してプレビュー
                            </Button>
                          </HStack>
                        </Flex>

                        {contentStats.isLarge && !showLargeEditor ? (
                          <Box
                            w="full"
                            p="3"
                            borderRadius="6px"
                            border="1px solid {colors.app.border}"
                            bg="app.bg.subtle"
                          >
                            <Text fontSize="xs" color="app.fg.muted" mb="2">
                              大容量ファイル（{contentStats.lines.toLocaleString()} 行 /{' '}
                              {formatBytes(contentStats.bytes)}）のため、操作レスポンス維持のためテキスト編集欄を折りたたんでいます（先頭 15 行のみ表示）。
                            </Text>
                            <Box
                              as="pre"
                              className="mono"
                              fontSize="11px"
                              color="app.fg.secondary"
                              overflowX="auto"
                              maxH="180px"
                              overflowY="auto"
                              m="0"
                              whiteSpace="pre"
                            >
                              {headSnippet}
                              {'\n...'}
                            </Box>
                          </Box>
                        ) : (
                          <Textarea
                            id="zonefile-content-textarea"
                            className="mono"
                            fontSize="xs"
                            rows={11}
                            maxH="45vh"
                            bg="app.bg.subtle"
                            placeholder={
                              '$ORIGIN sample.example.\n$TTL 3600\n@ IN SOA ns1.sample.example. hostmaster.sample.example. 2026121801 10800 3600 604800 300\n@ IN NS ns1.sample.example.\nwww IN A 192.0.2.80'
                            }
                            value={content}
                            onChange={(e) => {
                              setContent(e.target.value);
                              if (preview) setPreview(null);
                            }}
                          />
                        )}
                      </Field.Root>
                    </>
                  ) : (
                    <>
                      {/* Step 2: Import Options + Searchable / Paginated Preview */}
                      {preview && (
                        <Flex
                          justify="space-between"
                          align={{ base: 'flex-start', md: 'center' }}
                          direction={{ base: 'column', md: 'row' }}
                          gap="2"
                          pb="3"
                          borderBottom="1px solid {colors.app.border}"
                        >
                          <HStack gap="2" wrap="wrap">
                            <Badge size="sm" colorPalette="teal" className="mono">
                              $ORIGIN {preview.origin}
                            </Badge>
                            <Badge size="sm" colorPalette="blue" className="mono">
                              {preview.rrsets.length.toLocaleString()} RRsets
                            </Badge>
                            <Badge size="sm" colorPalette="gray" className="mono">
                              {preview.record_count.toLocaleString()} records
                            </Badge>
                            {preview.soa_serial && (
                              <Badge size="sm" colorPalette="gray" className="mono">
                                SOA {preview.soa_serial}
                              </Badge>
                            )}
                            {fileName && (
                              <Text fontSize="xs" color="app.fg.subtle" className="mono">
                                ({fileName})
                              </Text>
                            )}
                          </HStack>

                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => setActiveStep('input')}
                          >
                            ソースを変更 / 再解析
                          </Button>
                        </Flex>
                      )}

                      {/* Import Settings */}
                      {!isExisting ? (
                        <Grid templateColumns={{ base: '1fr', sm: '1fr 1fr', lg: '1.5fr 1fr 1fr 1fr' }} gap="3">
                          <Field.Root>
                            <Field.Label fontSize="xs">ゾーン名 ($ORIGIN 上書き)</Field.Label>
                            <Input
                              id="zonefile-origin-preview-input"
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
                        <Flex gap="4" wrap="wrap" align="flex-end">
                          <Field.Root maxW="420px" flex="1" minW="260px">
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

                          <HStack gap="2" pb="1.5">
                            <input
                              id="zonefile-include-soa"
                              type="checkbox"
                              checked={includeSoa}
                              onChange={(e) => setIncludeSoa(e.target.checked)}
                              style={{ accentColor: 'var(--chakra-colors-app-accent)' }}
                            />
                            <label
                              htmlFor="zonefile-include-soa"
                              style={{ fontSize: '13px', color: 'var(--chakra-colors-app-fg-muted)', cursor: 'pointer' }}
                            >
                              SOA レコードも上書きする
                            </label>
                          </HStack>
                        </Flex>
                      )}

                      {/* Collapsible Warnings List */}
                      {preview && preview.warnings.length > 0 && (
                        <Box
                          border="1px solid {colors.app.border.warning}"
                          bg="app.bg.warning"
                          borderRadius="6px"
                          px="3"
                          py="2"
                        >
                          <Flex
                            justify="space-between"
                            align="center"
                            cursor="pointer"
                            onClick={() => setWarningsExpanded((v) => !v)}
                          >
                            <HStack gap="2">
                              <AlertTriangle size={14} color="var(--chakra-colors-app-warning)" />
                              <Text fontSize="xs" fontWeight="600" color="app.warning">
                                解析時の警告 ({preview.warnings.length} 件)
                              </Text>
                            </HStack>
                            <Button type="button" size="2xs" variant="ghost" color="app.warning">
                              {warningsExpanded ? (
                                <>
                                  閉じる <ChevronUp size={13} />
                                </>
                              ) : (
                                <>
                                  詳細を見る <ChevronDown size={13} />
                                </>
                              )}
                            </Button>
                          </Flex>
                          {warningsExpanded && (
                            <Box
                              mt="2"
                              pt="2"
                              borderTop="1px solid {colors.app.border.warning}"
                              maxH="130px"
                              overflowY="auto"
                            >
                              <VStack align="stretch" gap="1">
                                {preview.warnings.map((w, idx) => (
                                  <Text key={idx} fontSize="xs" color="app.warning" className="mono">
                                    • {w}
                                  </Text>
                                ))}
                              </VStack>
                            </Box>
                          )}
                        </Box>
                      )}

                      <Separator borderColor="app.border" />

                      {/* Preview Filter Bar + Type Breakdown Chips */}
                      {preview && (
                        <VStack align="stretch" gap="2.5">
                          {/* Type breakdown chips */}
                          <HStack gap="1.5" wrap="wrap">
                            <Button
                              type="button"
                              size="2xs"
                              variant={previewType === 'ALL' ? 'solid' : 'outline'}
                              bg={previewType === 'ALL' ? '#0F766E' : undefined}
                              color={previewType === 'ALL' ? 'white' : 'app.fg.secondary'}
                              className="mono"
                              onClick={() => {
                                setPreviewType('ALL');
                                setPreviewPage(1);
                              }}
                            >
                              ALL ({preview.rrsets.length})
                            </Button>
                            {typeCounts.map(([rtype, count]) => (
                              <Button
                                key={rtype}
                                type="button"
                                size="2xs"
                                variant={previewType === rtype ? 'solid' : 'outline'}
                                bg={previewType === rtype ? '#0F766E' : undefined}
                                color={previewType === rtype ? 'white' : 'app.fg.secondary'}
                                className="mono"
                                onClick={() => {
                                  setPreviewType(rtype);
                                  setPreviewPage(1);
                                }}
                              >
                                {rtype} ({count})
                              </Button>
                            ))}
                          </HStack>

                          {/* Search + Page Size */}
                          <Flex
                            justify="space-between"
                            align={{ base: 'stretch', sm: 'center' }}
                            direction={{ base: 'column', sm: 'row' }}
                            gap="2"
                          >
                            <HStack gap="2" flex="1" maxW={{ base: 'full', sm: '360px' }}>
                              <Search size={14} color="var(--chakra-colors-app-fg-subtle)" />
                              <Input
                                id="zonefile-preview-search"
                                size="xs"
                                placeholder="FQDN・RDATA・タイプで検索..."
                                value={previewSearch}
                                onChange={(e) => {
                                  setPreviewSearch(e.target.value);
                                  setPreviewPage(1);
                                }}
                              />
                            </HStack>

                            <HStack gap="2" justify="flex-end" wrap="wrap">
                              <Text fontSize="xs" color="app.fg.subtle" className="mono">
                                {filteredPreviewRRSets.length === 0
                                  ? '0 件'
                                  : `${((safePreviewPage - 1) * previewPageSize + 1).toLocaleString()}–${Math.min(
                                      safePreviewPage * previewPageSize,
                                      filteredPreviewRRSets.length
                                    ).toLocaleString()} / ${filteredPreviewRRSets.length.toLocaleString()} RRsets`}
                              </Text>
                              <Box w="92px">
                                <select
                                  className="select-native mono"
                                  style={{ height: '28px', fontSize: '12px', padding: '0 8px' }}
                                  value={previewPageSize}
                                  onChange={(e) => {
                                    setPreviewPageSize(Number(e.target.value));
                                    setPreviewPage(1);
                                  }}
                                >
                                  <option value={25}>25 件</option>
                                  <option value={50}>50 件</option>
                                  <option value={100}>100 件</option>
                                </select>
                              </Box>
                            </HStack>
                          </Flex>

                          {/* Paginated Preview Table */}
                          <Box
                            maxH="40vh"
                            overflowY="auto"
                            overflowX="auto"
                            borderTop="1px solid {colors.app.border}"
                            borderBottom="1px solid {colors.app.border}"
                          >
                            <Table.Root size="sm" minW="620px">
                              <Table.Header position="sticky" top="0" bg="app.bg.subtle" zIndex={1}>
                                <Table.Row>
                                  <Table.ColumnHeader>Name</Table.ColumnHeader>
                                  <Table.ColumnHeader w="90px">Type</Table.ColumnHeader>
                                  <Table.ColumnHeader w="80px">TTL</Table.ColumnHeader>
                                  <Table.ColumnHeader>RDATA</Table.ColumnHeader>
                                </Table.Row>
                              </Table.Header>
                              <Table.Body>
                                {pagedPreviewRRSets.length === 0 ? (
                                  <Table.Row>
                                    <Table.Cell colSpan={4} textAlign="center" py="6" color="app.fg.subtle" fontSize="xs">
                                      条件に一致するレコードがありません。
                                    </Table.Cell>
                                  </Table.Row>
                                ) : (
                                  pagedPreviewRRSets.map((rr, idx) => {
                                    const rowKey = `${rr.name}-${rr.type}-${safePreviewPage}-${idx}`;
                                    const isExpanded = Boolean(expandedRrKeys[rowKey]);
                                    const visibleRecords =
                                      isExpanded || rr.records.length <= 3
                                        ? rr.records
                                        : rr.records.slice(0, 3);
                                    return (
                                      <Table.Row key={rowKey} _hover={{ bg: 'app.bg.subtle' }}>
                                        <Table.Cell className="mono" fontSize="xs" fontWeight="600" verticalAlign="top">
                                          {rr.name}
                                        </Table.Cell>
                                        <Table.Cell verticalAlign="top">
                                          <Badge size="xs" className="mono" colorPalette="teal">
                                            {rr.type}
                                          </Badge>
                                        </Table.Cell>
                                        <Table.Cell className="mono" fontSize="xs" color="app.fg.subtle" verticalAlign="top">
                                          {rr.ttl ?? '—'}
                                        </Table.Cell>
                                        <Table.Cell className="mono" fontSize="xs" wordBreak="break-all">
                                          <VStack align="start" gap="0.5">
                                            {visibleRecords.map((r, rIdx) => (
                                              <Text key={rIdx} fontSize="xs" color="app.fg">
                                                {r.content}
                                              </Text>
                                            ))}
                                            {rr.records.length > 3 && (
                                              <Button
                                                type="button"
                                                size="2xs"
                                                variant="ghost"
                                                color="app.accent"
                                                px="1"
                                                onClick={() =>
                                                  setExpandedRrKeys((prev) => ({
                                                    ...prev,
                                                    [rowKey]: !prev[rowKey],
                                                  }))
                                                }
                                              >
                                                {isExpanded
                                                  ? '折りたたむ'
                                                  : `+ 他 ${rr.records.length - 3} 件を表示`}
                                              </Button>
                                            )}
                                          </VStack>
                                        </Table.Cell>
                                      </Table.Row>
                                    );
                                  })
                                )}
                              </Table.Body>
                            </Table.Root>
                          </Box>

                          {/* Pagination Controls */}
                          {totalPreviewPages > 1 && (
                            <Flex justify="space-between" align="center" wrap="wrap" gap="2">
                              <Text fontSize="xs" color="app.fg.subtle" className="mono">
                                ページ {safePreviewPage} / {totalPreviewPages}
                              </Text>
                              <HStack gap="1.5">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={safePreviewPage <= 1}
                                  onClick={() => setPreviewPage(1)}
                                >
                                  最初
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={safePreviewPage <= 1}
                                  onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                                >
                                  <ChevronLeft size={13} /> 前へ
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={safePreviewPage >= totalPreviewPages}
                                  onClick={() =>
                                    setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))
                                  }
                                >
                                  次へ <ChevronRight size={13} />
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={safePreviewPage >= totalPreviewPages}
                                  onClick={() => setPreviewPage(totalPreviewPages)}
                                >
                                  最後
                                </Button>
                              </HStack>
                            </Flex>
                          )}
                        </VStack>
                      )}
                    </>
                  )}
                </VStack>
              </Dialog.Body>

              {/* Fixed Footer */}
              <Dialog.Footer
                borderTop="1px solid {colors.app.border}"
                flexShrink={0}
                justifyContent="space-between"
                flexWrap="wrap"
                gap="2"
              >
                <Text fontSize="xs" color="app.fg.subtle" className="mono" wordBreak="break-all">
                  {preview
                    ? `${preview.origin} · ${preview.rrsets.length.toLocaleString()} RRsets (${preview.record_count.toLocaleString()} records)`
                    : contentStats.lines > 0
                      ? `${contentStats.lines.toLocaleString()} 行 (${formatBytes(contentStats.bytes)})`
                      : 'ファイルを選択または貼り付けてください'}
                </Text>

                <HStack gap="2" wrap="wrap" justify="flex-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={resetAndClose}
                    disabled={submitting}
                  >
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
                </HStack>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
