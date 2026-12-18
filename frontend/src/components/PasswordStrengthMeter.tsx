import { Box, HStack, Text } from '@chakra-ui/react';

interface Props {
  password: string;
  minLength?: number;
}

/**
 * OWASP Authentication Cheat Sheet / NIST SP 800-63B strength indicator:
 * Evaluates passphrase length and character variety without imposing arbitrary composition rules.
 */
export function PasswordStrengthMeter({ password, minLength = 15 }: Props) {
  const len = Array.from(password).length;
  const uniqueChars = new Set(password).size;

  let score = 0;
  if (len >= 8) score += 1;
  if (len >= minLength) score += 1;
  if (len >= 20 && uniqueChars >= 8) score += 1;
  if (len >= 28 && uniqueChars >= 12) score += 1;
  if (len > 0 && uniqueChars <= 2) score = 0;

  const labels = [
    { text: '不足 (Too short)', color: '#DC2626' },
    { text: '弱 (Weak)', color: '#EA580C' },
    { text: '標準 (Acceptable)', color: '#D97706' },
    { text: '強固 (Strong)', color: '#0D9488' },
    { text: '非常に強固 (Excellent)', color: '#059669' },
  ];

  const meta = labels[Math.min(score, 4)];

  return (
    <Box mt="2">
      <HStack gap="1.5" mb="1">
        {[1, 2, 3, 4].map((idx) => (
          <Box
            key={idx}
            flex="1"
            h="5px"
            borderRadius="full"
            bg={score >= idx ? meta.color : 'app.border'}
            transition="background-color 0.2s ease"
          />
        ))}
      </HStack>
      <HStack justify="space-between" fontSize="xs">
        <Text color={len === 0 ? 'fg.muted' : meta.color} fontWeight="500">
          {len === 0 ? `推奨: ${minLength}文字以上のパスフレーズ (スペース・日本語も利用可)` : meta.text}
        </Text>
        <Text color="fg.muted" className="mono">
          {len} / 128 chars
        </Text>
      </HStack>
    </Box>
  );
}
