import React, { useEffect, useState } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  Alert,
  Box,
  Button,
  Center,
  Field,
  Heading,
  HStack,
  Input,
  Spinner,
  Text,
  VStack,
} from '@chakra-ui/react';
import { Lock, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiError, AuthStatusResponse, LoginResponse, MeResponse } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';

export const Route = createFileRoute('/login')({
  component: LoginPage,
});

function LoginPage() {
  const { applyAuthenticated } = useAuth();
  const navigate = useNavigate();

  const [statusLoading, setStatusLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [minPasswordLen, setMinPasswordLen] = useState(15);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AuthStatusResponse>('/auth/status')
      .then((res) => {
        setNeedsSetup(res.needs_setup);
        setMinPasswordLen(res.min_password_length);
      })
      .catch(() => {
        setError('バックエンド API への接続に失敗しました。サーバが起動しているか確認してください。');
      })
      .finally(() => setStatusLoading(false));
  }, []);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('確認用パスワードが一致しません。');
      return;
    }
    setSubmitting(true);
    try {
      const me = await apiFetch<MeResponse>('/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          username,
          email: email.trim() || undefined,
          password,
        }),
      });
      applyAuthenticated(me);
      await navigate({ to: '/' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '初期設定に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      if (res.status === 'mfa_required') {
        setMfaChallenge(res.challenge_token);
        setTotpCode('');
      } else {
        applyAuthenticated(res);
        await navigate({ to: '/' });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ログインに失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<LoginResponse>('/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ challenge_token: mfaChallenge, code: totpCode }),
      });
      if (res.status === 'authenticated') {
        applyAuthenticated(res);
        await navigate({ to: '/' });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '認証コードが正しくありません。');
    } finally {
      setSubmitting(false);
    }
  };

  if (statusLoading) {
    return (
      <Center minH="100vh" bg="#F7F9FC">
        <Spinner size="lg" color="#0F766E" />
      </Center>
    );
  }

  return (
    <Center minH="100vh" bg="#FFFFFF" px="4" py="10">
      <Box w="100%" maxW="400px">
        <VStack align="stretch" gap="6">
          <HStack gap="3">
            <Center
              w="40px"
              h="40px"
              borderRadius="10px"
              bg="#0F766E"
              color="white"
              fontWeight="700"
              className="mono"
            >
              DNS
            </Center>
            <Box>
              <Heading as="h1" size="md" color="#0F172A">
                PowerDNS Control
              </Heading>
              <Text fontSize="xs" color="#64748B">
                {needsSetup
                  ? '初期管理者アカウントのセットアップ'
                  : mfaChallenge
                    ? '多要素認証 (TOTP)'
                    : 'Authoritative DNS Web Console'}
              </Text>
            </Box>
          </HStack>

          {error && (
            <Alert.Root status="error" size="sm">
              <Alert.Indicator />
              <Alert.Title>{error}</Alert.Title>
            </Alert.Root>
          )}

          {needsSetup ? (
            <form onSubmit={handleSetup}>
              <VStack align="stretch" gap="4">
                <Text fontSize="sm" color="#475569">
                  初回起動のため管理者アカウントを作成します。OWASP / NIST SP 800-63B に準拠し、
                  {minPasswordLen}文字以上のパスフレーズを設定してください。
                </Text>

                <Field.Root required>
                  <Field.Label fontSize="sm">ユーザー名</Field.Label>
                  <Input
                    id="setup-username"
                    name="username"
                    autoComplete="username"
                    placeholder="admin"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </Field.Root>

                <Field.Root>
                  <Field.Label fontSize="sm">メールアドレス (任意)</Field.Label>
                  <Input
                    id="setup-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="admin@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field.Root>

                <Field.Root required>
                  <Field.Label fontSize="sm">パスフレーズ ({minPasswordLen}〜128文字)</Field.Label>
                  <Input
                    id="setup-password"
                    name="new-password"
                    type="password"
                    autoComplete="new-password"
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <PasswordStrengthMeter password={password} minLength={minPasswordLen} />
                </Field.Root>

                <Field.Root required>
                  <Field.Label fontSize="sm">パスフレーズ (確認)</Field.Label>
                  <Input
                    id="setup-password-confirm"
                    name="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </Field.Root>

                <Button
                  id="setup-submit"
                  type="submit"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={submitting}
                  mt="2"
                >
                  <ShieldCheck size={16} /> 管理者アカウントを作成して開始
                </Button>
              </VStack>
            </form>
          ) : mfaChallenge ? (
            <form onSubmit={handleMfaVerify}>
              <VStack align="stretch" gap="4">
                <Text fontSize="sm" color="#475569">
                  認証アプリ (Authenticator) に表示されている 6桁のワンタイムコードを入力してください。
                </Text>

                <Field.Root required>
                  <Field.Label fontSize="sm">認証コード (6桁)</Field.Label>
                  <Input
                    id="login-totp-code"
                    name="one-time-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    className="mono"
                    fontSize="lg"
                    letterSpacing="0.2em"
                    textAlign="center"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    autoFocus
                  />
                </Field.Root>

                <Button
                  id="mfa-verify-submit"
                  type="submit"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={submitting}
                >
                  検証してサインイン
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setMfaChallenge(null);
                    setError(null);
                  }}
                >
                  ログイン画面に戻る
                </Button>
              </VStack>
            </form>
          ) : (
            <form onSubmit={handleLogin}>
              <VStack align="stretch" gap="4">
                <Field.Root required>
                  <Field.Label fontSize="sm">ユーザー名またはメールアドレス</Field.Label>
                  <Input
                    id="login-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoFocus
                  />
                </Field.Root>

                <Field.Root required>
                  <Field.Label fontSize="sm">パスワード</Field.Label>
                  <Input
                    id="login-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field.Root>

                <Button
                  id="login-submit"
                  type="submit"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={submitting}
                  mt="1"
                >
                  <Lock size={15} /> サインイン
                </Button>
              </VStack>
            </form>
          )}

          <Box pt="3" borderTop="1px solid #F1F5F9" fontSize="xs" color="#64748B">
            Argon2id + 256-bit HttpOnly セッション + Synchronizer CSRF + OWASP ロックアウト保護
          </Box>
        </VStack>
      </Box>
    </Center>
  );
}
