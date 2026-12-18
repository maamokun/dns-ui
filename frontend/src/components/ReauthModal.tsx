import React, { useState } from 'react';
import { Alert, Button, Dialog, Field, Input, Portal, Text, VStack } from '@chakra-ui/react';
import { ShieldAlert } from 'lucide-react';
import { apiFetch, ApiError } from '../api/client';

interface Props {
  open: boolean;
  mfaEnabled: boolean;
  onComplete: (ok: boolean) => void;
}

export function ReauthModal({ open, mfaEnabled, onComplete }: Props) {
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    setPassword('');
    setTotpCode('');
    setError(null);
    onComplete(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(
        '/auth/reauth',
        {
          method: 'POST',
          body: JSON.stringify({
            current_password: password,
            totp_code: mfaEnabled ? totpCode : undefined,
          }),
        },
        false
      );
      setPassword('');
      setTotpCode('');
      onComplete(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '再認証に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(details) => {
        if (!details.open) handleClose();
      }}
      placement="center"
    >
      <Portal>
        <Dialog.Backdrop bg="blackAlpha.500" backdropFilter="blur(2px)" />
        <Dialog.Positioner p="3">
          <Dialog.Content bg="app.bg" borderRadius="xl" boxShadow="xl" maxW="440px" w="full" p="1">
            <form onSubmit={handleSubmit}>
              <Dialog.Header pb="2">
                <Dialog.Title display="flex" alignItems="center" gap="2" fontSize="lg">
                  <ShieldAlert size={20} color="var(--chakra-colors-app-accent)" />
                  機密操作のための再認証
                </Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <VStack align="stretch" gap="4">
                  <Text fontSize="sm" color="app.fg.muted">
                    OWASPガイドラインに基づき、この操作を続行するには現在のパスワードによる再認証が必要です（成功時にセッションIDも自動ローテーションされます）。
                  </Text>
                  {error && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title>{error}</Alert.Title>
                    </Alert.Root>
                  )}
                  <Field.Root required>
                    <Field.Label fontSize="sm">現在のパスワード</Field.Label>
                    <Input
                      id="reauth-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoFocus
                    />
                  </Field.Root>
                  {mfaEnabled && (
                    <Field.Root required>
                      <Field.Label fontSize="sm">TOTP 認証コード (6桁)</Field.Label>
                      <Input
                        id="reauth-totp"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="123456"
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        className="mono"
                      />
                    </Field.Root>
                  )}
                </VStack>
              </Dialog.Body>
              <Dialog.Footer gap="2">
                <Button variant="outline" onClick={handleClose} disabled={submitting}>
                  キャンセル
                </Button>
                <Button
                  type="submit"
                  bg="#0F766E"
                  color="white"
                  _hover={{ bg: '#115E59' }}
                  loading={submitting}
                >
                  再認証して続行
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
