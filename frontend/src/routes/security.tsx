import React, { useCallback, useEffect, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Field,
  Flex,
  Grid,
  Heading,
  HStack,
  Input,
  Separator,
  Table,
  Tabs,
  Text,
  VStack,
} from '@chakra-ui/react';
import {
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  AuditLogEntry,
  SessionSummary,
  UserDto,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';

export const Route = createFileRoute('/security')({
  component: SecurityPage,
});

function SecurityPage() {
  const { session, refreshSession, requestReauth } = useAuth();
  const isAdmin = session?.user.role === 'admin';

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  // MFA enrollment state
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaUri, setMfaUri] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Admin create user state
  const [newUsername, setNewUsername] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'operator' | 'viewer' | 'admin'>('operator');

  const loadSecurityData = useCallback(async () => {
    try {
      const sList = await apiFetch<SessionSummary[]>('/auth/sessions');
      setSessions(sList);
      if (isAdmin) {
        const [uList, logs] = await Promise.all([
          apiFetch<UserDto[]>('/users').catch(() => []),
          apiFetch<AuditLogEntry[]>('/audit-logs?limit=100').catch(() => []),
        ]);
        setUsers(uList);
        setAuditLogs(logs);
      }
    } catch {
      // ignore
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadSecurityData();
  }, [loadSecurityData]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword !== confirmNewPassword) {
      setError('新しいパスワードの確認入力が一致しません。');
      return;
    }
    setChangingPw(true);
    try {
      const res = await apiFetch<{ revoked_other_sessions: number }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setNotice(
        `パスワードを変更し、現在のセッションIDをローテーションしました（他端末セッション ${res.revoked_other_sessions} 件を失効）。`
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      await refreshSession();
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'パスワード変更に失敗しました。');
    } finally {
      setChangingPw(false);
    }
  };

  const handleStartMfaEnroll = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ secret: string; otpauth_uri: string }>('/auth/mfa/enroll', {
        method: 'POST',
      });
      setMfaSecret(res.secret);
      setMfaUri(res.otpauth_uri);
      setMfaCode('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'MFA 登録の開始に失敗しました。');
    }
  };

  const handleConfirmMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/auth/mfa/confirm', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode }),
      });
      setMfaSecret(null);
      setMfaUri(null);
      setMfaCode('');
      setNotice('TOTP 多要素認証を有効化し、セッションIDをローテーションしました。');
      await refreshSession();
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '認証コードの検証に失敗しました。');
    }
  };

  const handleDisableMfa = async () => {
    if (!window.confirm('TOTP 多要素認証を無効化しますか？')) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/auth/mfa/disable', { method: 'POST' });
      setNotice('TOTP 多要素認証を無効化しました。');
      await refreshSession();
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'MFA の無効化に失敗しました。');
    }
  };

  const handleRevokeSession = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/auth/sessions/${id}`, { method: 'DELETE' });
      setNotice('指定セッションを失効させました。');
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'セッション失効に失敗しました。');
    }
  };

  const handleRevokeOthers = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ revoked: number }>('/auth/sessions/revoke-others', {
        method: 'POST',
      });
      setNotice(`他のセッション ${res.revoked} 件をすべて失効させました。`);
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '失効処理に失敗しました。');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          email: newUserEmail.trim() || undefined,
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      setNotice(`ユーザー "${newUsername}" を作成しました。`);
      setNewUsername('');
      setNewUserEmail('');
      setNewUserPassword('');
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ユーザー作成に失敗しました。');
    }
  };

  const handleDeleteUser = async (u: UserDto) => {
    if (!window.confirm(`ユーザー "${u.username}" を削除しますか？`)) return;
    setError(null);
    try {
      await apiFetch(`/users/${u.id}`, { method: 'DELETE' });
      setNotice(`ユーザー "${u.username}" を削除しました。`);
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ユーザー削除に失敗しました。');
    }
  };

  const minPwLen = session?.user.mfa_enabled ? 8 : 15;

  return (
    <VStack align="stretch" gap="7" w="full" minW="0">
      <Flex
        justify="space-between"
        align={{ base: 'stretch', md: 'flex-end' }}
        direction={{ base: 'column', md: 'row' }}
        gap="3"
        minW="0"
      >
        <Box minW="0">
          <Heading as="h1" size={{ base: 'lg', md: 'xl' }} color="#0F172A">
            認証・セッション管理 (OWASP 準拠)
          </Heading>
          <Text fontSize="sm" color="#64748B" mt="0.5">
            OWASP Authentication &amp; Session Management Cheat Sheet に準拠した認証・セッション・監査ログを管理します
          </Text>
        </Box>
        <HStack gap="2" wrap="wrap">
          <Button size="sm" variant="outline" onClick={() => void requestReauth()}>
            <ShieldAlert size={14} /> ステップアップ再認証
          </Button>
          <Button size="sm" variant="ghost" onClick={loadSecurityData}>
            <RefreshCw size={14} /> 更新
          </Button>
        </HStack>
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

      {/* Single flat session telemetry strip (responsive) */}
      {session && (
        <Grid
          templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }}
          gap={{ base: '4', md: '6' }}
          py="4"
          borderTop="1px solid #E2E8F0"
          borderBottom="1px solid #E2E8F0"
          w="full"
          minW="0"
        >
          <Box minW="0">
            <Text fontSize="11px" color="#64748B" fontWeight="600" textTransform="uppercase">
              セッション保護方式
            </Text>
            <Text fontSize="sm" fontWeight="700" mt="1" color="#0F766E" wordBreak="break-word">
              256-bit Opaque + SHA-256
            </Text>
            <Text fontSize="xs" color="#64748B" wordBreak="break-word">
              HttpOnly / SameSite=Strict / CSRF
            </Text>
          </Box>
          <Box minW="0" borderLeft={{ lg: '1px solid #E2E8F0' }} pl={{ lg: '6' }}>
            <Text fontSize="11px" color="#64748B" fontWeight="600" textTransform="uppercase">
              アイドルタイムアウト
            </Text>
            <Text fontSize="sm" fontWeight="700" mt="1" className="mono" wordBreak="break-word">
              {new Date(session.idle_expires_at).toLocaleTimeString('ja-JP')}
            </Text>
            <Text fontSize="xs" color="#64748B">
              自動延長・定期ローテーション
            </Text>
          </Box>
          <Box minW="0" borderLeft={{ lg: '1px solid #E2E8F0' }} pl={{ lg: '6' }}>
            <Text fontSize="11px" color="#64748B" fontWeight="600" textTransform="uppercase">
              絶対タイムアウト
            </Text>
            <Text fontSize="sm" fontWeight="700" mt="1" className="mono" wordBreak="break-word">
              {new Date(session.absolute_expires_at).toLocaleString('ja-JP')}
            </Text>
            <Text fontSize="xs" color="#64748B">
              最大セッション寿命
            </Text>
          </Box>
          <Box minW="0" borderLeft={{ lg: '1px solid #E2E8F0' }} pl={{ lg: '6' }}>
            <Text fontSize="11px" color="#64748B" fontWeight="600" textTransform="uppercase">
              機密操作の再認証状態
            </Text>
            <HStack gap="2" mt="1" wrap="wrap">
              <Badge size="xs" colorPalette={session.reauth_valid ? 'green' : 'orange'}>
                {session.reauth_valid ? '有効 (5分以内)' : '要再認証'}
              </Badge>
              <Text fontSize="xs" color="#64748B">
                MFA: {session.user.mfa_enabled ? '有効' : '未設定'}
              </Text>
            </HStack>
          </Box>
        </Grid>
      )}

      {/* Responsive horizontally-scrollable underline tabs */}
      <Tabs.Root defaultValue="account" variant="line" w="full" minW="0">
        <Tabs.List
          borderBottom="1px solid #E2E8F0"
          overflowX="auto"
          overflowY="hidden"
          whiteSpace="nowrap"
          flexWrap="nowrap"
          w="full"
          maxW="100%"
        >
          <Tabs.Trigger value="account" flexShrink={0}>
            パスワード &amp; MFA
          </Tabs.Trigger>
          <Tabs.Trigger value="sessions" flexShrink={0}>
            アクティブセッション ({sessions.length})
          </Tabs.Trigger>
          {isAdmin && (
            <Tabs.Trigger value="users" flexShrink={0}>
              ユーザー管理 ({users.length})
            </Tabs.Trigger>
          )}
          {isAdmin && (
            <Tabs.Trigger value="audit" flexShrink={0}>
              監査ログ ({auditLogs.length})
            </Tabs.Trigger>
          )}
        </Tabs.List>

        <Box pt="6" w="full" minW="0">
          {/* Tab 1: Password & MFA */}
          <Tabs.Content value="account">
            <Grid templateColumns={{ base: 'minmax(0, 1fr)', lg: '1fr 1fr' }} gap="10" w="full">
              <Box minW="0">
                <Heading as="h2" size="md" mb="1.5">
                  パスワード変更
                </Heading>
                <Text fontSize="xs" color="#64748B" mb="4">
                  NIST SP 800-63B / OWASP 準拠: 現在のパスワード確認が必須。文字種制限なし（{minPwLen}〜128文字、スペースや日本語利用可）。変更時に他セッションを自動失効します。
                </Text>
                <form onSubmit={handleChangePassword}>
                  <VStack align="stretch" gap="3.5">
                    <Field.Root required>
                      <Field.Label fontSize="xs">現在のパスワード</Field.Label>
                      <Input
                        size="sm"
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                      />
                    </Field.Root>
                    <Field.Root required>
                      <Field.Label fontSize="xs">新しいパスフレーズ</Field.Label>
                      <Input
                        size="sm"
                        type="password"
                        autoComplete="new-password"
                        maxLength={128}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                      <PasswordStrengthMeter password={newPassword} minLength={minPwLen} />
                    </Field.Root>
                    <Field.Root required>
                      <Field.Label fontSize="xs">新しいパスフレーズ (確認)</Field.Label>
                      <Input
                        size="sm"
                        type="password"
                        autoComplete="new-password"
                        maxLength={128}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                      />
                    </Field.Root>
                    <Box pt="1">
                      <Button
                        type="submit"
                        size="sm"
                        bg="#0F766E"
                        color="white"
                        _hover={{ bg: '#115E59' }}
                        loading={changingPw}
                      >
                        <KeyRound size={14} /> パスワードを変更
                      </Button>
                    </Box>
                  </VStack>
                </form>
              </Box>

              <Box
                minW="0"
                borderTop={{ base: '1px solid #E2E8F0', lg: 'none' }}
                pt={{ base: '6', lg: '0' }}
                borderLeft={{ lg: '1px solid #E2E8F0' }}
                pl={{ lg: '10' }}
              >
                <Heading as="h2" size="md" mb="1.5">
                  多要素認証 (TOTP / RFC 6238)
                </Heading>
                <Text fontSize="xs" color="#64748B" mb="4">
                  Google Authenticator / 1Password / Bitwarden などの TOTP アプリで2段階認証を有効化できます。シークレットは AES-256-GCM で暗号化保存されます。
                </Text>

                {session?.user.mfa_enabled ? (
                  <VStack align="start" gap="4">
                    <Alert.Root status="success">
                      <ShieldCheck size={18} />
                      <Alert.Title ml="2">TOTP 多要素認証は現在有効です。</Alert.Title>
                    </Alert.Root>
                    <Button variant="outline" colorPalette="red" size="sm" onClick={handleDisableMfa}>
                      MFA を無効化 (要再認証)
                    </Button>
                  </VStack>
                ) : mfaSecret ? (
                  <VStack align="stretch" gap="4" pt="2" minW="0">
                    <Text fontSize="xs" fontWeight="600">
                      1. 以下のシークレットキーまたは otpauth URI を認証アプリに登録してください:
                    </Text>
                    <Box minW="0">
                      <Text fontSize="11px" color="#64748B">
                        Base32 Secret:
                      </Text>
                      <Code className="mono" fontSize="sm" p="2" display="block" mt="1" wordBreak="break-all">
                        {mfaSecret}
                      </Code>
                    </Box>
                    {mfaUri && (
                      <Box minW="0">
                        <Text fontSize="11px" color="#64748B">
                          otpauth URI:
                        </Text>
                        <Code className="mono" fontSize="11px" p="2" display="block" mt="1" wordBreak="break-all">
                          {mfaUri}
                        </Code>
                      </Box>
                    )}
                    <form onSubmit={handleConfirmMfa}>
                      <HStack gap="2">
                        <Input
                          size="sm"
                          minW="0"
                          className="mono"
                          maxLength={6}
                          placeholder="6桁のコード"
                          value={mfaCode}
                          onChange={(e) => setMfaCode(e.target.value)}
                        />
                        <Button type="submit" bg="#0F766E" color="white" size="sm" flexShrink={0}>
                          確認して有効化
                        </Button>
                      </HStack>
                    </form>
                  </VStack>
                ) : (
                  <Button
                    id="mfa-enroll-btn"
                    bg="#0F766E"
                    color="white"
                    _hover={{ bg: '#115E59' }}
                    size="sm"
                    onClick={handleStartMfaEnroll}
                  >
                    <ShieldCheck size={14} /> TOTP MFA をセットアップ
                  </Button>
                )}
              </Box>
            </Grid>
          </Tabs.Content>

          {/* Tab 2: Active Sessions */}
          <Tabs.Content value="sessions">
            <Flex
              justify="space-between"
              align={{ base: 'stretch', sm: 'center' }}
              direction={{ base: 'column', sm: 'row' }}
              mb="4"
              gap="2"
            >
              <Text fontSize="sm" color="#475569">
                現在有効なサーバーサイドセッション一覧です。不審な端末のセッションは即座に失効できます。
              </Text>
              <Button size="xs" variant="outline" colorPalette="red" onClick={handleRevokeOthers} flexShrink={0}>
                <LogOut size={13} /> 他の全セッションを失効
              </Button>
            </Flex>
            <Box overflowX="auto" w="full" maxW="100%">
              <Table.Root size="sm" minW="620px">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>状態</Table.ColumnHeader>
                    <Table.ColumnHeader>IP アドレス</Table.ColumnHeader>
                    <Table.ColumnHeader>User-Agent</Table.ColumnHeader>
                    <Table.ColumnHeader>最終アクティビティ</Table.ColumnHeader>
                    <Table.ColumnHeader>絶対期限</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {sessions.map((s) => (
                    <Table.Row key={s.id} _hover={{ bg: '#F8FAFC' }}>
                      <Table.Cell>
                        {s.is_current ? (
                          <Badge size="xs" colorPalette="teal">
                            現在の端末
                          </Badge>
                        ) : (
                          <Badge size="xs" colorPalette="gray">
                            他端末
                          </Badge>
                        )}
                      </Table.Cell>
                      <Table.Cell className="mono" fontSize="xs">
                        {s.ip_address}
                      </Table.Cell>
                      <Table.Cell fontSize="xs" maxW="280px" truncate>
                        {s.user_agent}
                      </Table.Cell>
                      <Table.Cell className="mono" fontSize="xs">
                        {new Date(s.last_activity_at).toLocaleString('ja-JP')}
                      </Table.Cell>
                      <Table.Cell className="mono" fontSize="xs">
                        {new Date(s.absolute_expires_at).toLocaleString('ja-JP')}
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        {!s.is_current && (
                          <Button
                            size="xs"
                            variant="ghost"
                            colorPalette="red"
                            onClick={() => handleRevokeSession(s.id)}
                          >
                            失効
                          </Button>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Box>
          </Tabs.Content>

          {/* Tab 3: Admin Users */}
          {isAdmin && (
            <Tabs.Content value="users">
              <VStack align="stretch" gap="6" minW="0">
                <Box minW="0">
                  <Heading as="h3" size="sm" mb="3" color="#334155">
                    新規ユーザー作成 (要再認証)
                  </Heading>
                  <form onSubmit={handleCreateUser}>
                    <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: '1fr 1.2fr 1.5fr 0.8fr auto' }} gap="3" alignItems="end" w="full">
                      <Input
                        size="sm"
                        placeholder="username"
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                        required
                      />
                      <Input
                        size="sm"
                        type="email"
                        placeholder="email (任意)"
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                      />
                      <Input
                        size="sm"
                        type="password"
                        placeholder="パスフレーズ (15文字以上)"
                        value={newUserPassword}
                        onChange={(e) => setNewUserPassword(e.target.value)}
                        required
                      />
                      <select
                        className="select-native"
                        style={{ height: '32px', fontSize: '13px' }}
                        value={newUserRole}
                        onChange={(e) =>
                          setNewUserRole(e.target.value as 'admin' | 'operator' | 'viewer')
                        }
                      >
                        <option value="operator">operator</option>
                        <option value="viewer">viewer</option>
                        <option value="admin">admin</option>
                      </select>
                      <Button type="submit" size="sm" bg="#0F766E" color="white">
                        <UserPlus size={14} /> 作成
                      </Button>
                    </Grid>
                  </form>
                </Box>

                <Separator borderColor="#E2E8F0" />

                <Box overflowX="auto" w="full" maxW="100%">
                  <Table.Root size="sm" minW="540px">
                    <Table.Header>
                      <Table.Row>
                        <Table.ColumnHeader>ユーザー名</Table.ColumnHeader>
                        <Table.ColumnHeader>メール</Table.ColumnHeader>
                        <Table.ColumnHeader>ロール</Table.ColumnHeader>
                        <Table.ColumnHeader>MFA</Table.ColumnHeader>
                        <Table.ColumnHeader>作成日時</Table.ColumnHeader>
                        <Table.ColumnHeader textAlign="right">操作</Table.ColumnHeader>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {users.map((u) => (
                        <Table.Row key={u.id} _hover={{ bg: '#F8FAFC' }}>
                          <Table.Cell fontWeight="600" fontSize="xs">
                            {u.username}
                          </Table.Cell>
                          <Table.Cell fontSize="xs" color="#475569">
                            {u.email || '—'}
                          </Table.Cell>
                          <Table.Cell>
                            <Badge size="xs" colorPalette={u.role === 'admin' ? 'teal' : 'blue'}>
                              {u.role}
                            </Badge>
                          </Table.Cell>
                          <Table.Cell>
                            <Badge size="xs" colorPalette={u.mfa_enabled ? 'green' : 'gray'}>
                              {u.mfa_enabled ? 'ON' : 'OFF'}
                            </Badge>
                          </Table.Cell>
                          <Table.Cell className="mono" fontSize="xs">
                            {new Date(u.created_at).toLocaleString('ja-JP')}
                          </Table.Cell>
                          <Table.Cell textAlign="right">
                            {u.id !== session?.user.id && (
                              <Button
                                size="xs"
                                variant="ghost"
                                colorPalette="red"
                                onClick={() => handleDeleteUser(u)}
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
              </VStack>
            </Tabs.Content>
          )}

          {/* Tab 4: Security Audit Log */}
          {isAdmin && (
            <Tabs.Content value="audit">
              <Box overflowX="auto" maxH="480px" overflowY="auto" w="full" maxW="100%">
                <Table.Root size="sm" minW="620px">
                  <Table.Header>
                    <Table.Row>
                      <Table.ColumnHeader>日時</Table.ColumnHeader>
                      <Table.ColumnHeader>イベント</Table.ColumnHeader>
                      <Table.ColumnHeader>結果</Table.ColumnHeader>
                      <Table.ColumnHeader>ユーザー</Table.ColumnHeader>
                      <Table.ColumnHeader>対象</Table.ColumnHeader>
                      <Table.ColumnHeader>IP</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {auditLogs.map((log) => (
                      <Table.Row key={log.id} _hover={{ bg: '#F8FAFC' }}>
                        <Table.Cell className="mono" fontSize="xs" color="#64748B">
                          {new Date(log.created_at).toLocaleString('ja-JP')}
                        </Table.Cell>
                        <Table.Cell className="mono" fontSize="xs" fontWeight="600">
                          {log.event_type}
                        </Table.Cell>
                        <Table.Cell>
                          <Badge
                            size="xs"
                            colorPalette={
                              log.outcome === 'success'
                                ? 'green'
                                : log.outcome === 'blocked'
                                  ? 'orange'
                                  : 'red'
                            }
                          >
                            {log.outcome}
                          </Badge>
                        </Table.Cell>
                        <Table.Cell fontSize="xs">{log.username || '—'}</Table.Cell>
                        <Table.Cell className="mono" fontSize="xs" color="#475569">
                          {log.resource || '—'}
                        </Table.Cell>
                        <Table.Cell className="mono" fontSize="xs">
                          {log.ip_address}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Root>
              </Box>
            </Tabs.Content>
          )}
        </Box>
      </Tabs.Root>
    </VStack>
  );
}
