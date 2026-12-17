import React from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Badge,
  Box,
  Button,
  Flex,
  HStack,
  Separator,
  Text,
  VStack,
} from '@chakra-ui/react';
import {
  Activity,
  ArrowLeftRight,
  Globe,
  KeyRound,
  LogOut,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const NAV_ITEMS = [
  { to: '/', label: '概要・検索', icon: Activity },
  { to: '/zones', label: 'ゾーン管理', icon: Globe },
  { to: '/transfers', label: 'AXFR / IXFR 転送', icon: ArrowLeftRight },
  { to: '/tsig', label: 'TSIG 鍵管理', icon: KeyRound },
  { to: '/servers', label: 'PowerDNS サーバ', icon: Server },
  { to: '/security', label: '認証・セッション', icon: ShieldCheck },
] as const;

export function Layout({ children }: { children: React.ReactNode }) {
  const { session, servers, selectedServerId, setSelectedServerId, logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const handleLogout = async () => {
    await logout();
    await navigate({ to: '/login' });
  };

  return (
    <Flex minH="100vh" bg="#FFFFFF">
      {/* Subtle tinted sidebar separated by a single hairline */}
      <Box
        as="aside"
        w={{ base: '220px', lg: '248px' }}
        flexShrink={0}
        bg="#F8FAFC"
        borderRight="1px solid #E2E8F0"
        display="flex"
        flexDirection="column"
        position="sticky"
        top="0"
        h="100vh"
      >
        <Box px="5" py="5">
          <HStack gap="2.5">
            <Flex
              w="30px"
              h="30px"
              borderRadius="6px"
              bg="#0F766E"
              color="white"
              align="center"
              justify="center"
              fontWeight="700"
              fontSize="xs"
              className="mono"
            >
              DNS
            </Flex>
            <Box>
              <Text fontWeight="700" fontSize="sm" color="#0F172A" lineHeight="1.2">
                PowerDNS Control
              </Text>
              <Text fontSize="11px" color="#64748B">
                Authoritative Console
              </Text>
            </Box>
          </HStack>
        </Box>

        <Box px="4" pb="4">
          <Text
            fontSize="11px"
            fontWeight="600"
            textTransform="uppercase"
            letterSpacing="0.06em"
            color="#64748B"
            mb="1.5"
          >
            接続先サーバ
          </Text>
          {servers.length > 0 ? (
            <select
              id="global-server-select"
              className="select-native"
              value={selectedServerId}
              onChange={(e) => setSelectedServerId(e.target.value)}
            >
              {servers.map((srv) => (
                <option key={srv.id} value={srv.id}>
                  {srv.name} ({srv.dns_host}:{srv.dns_port})
                </option>
              ))}
            </select>
          ) : (
            <Text fontSize="xs" color="#64748B" py="1">
              未登録（サーバ設定から追加）
            </Text>
          )}
        </Box>

        <Separator borderColor="#E2E8F0" />

        <VStack as="nav" align="stretch" gap="0.5" p="3" flex="1" overflowY="auto">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
            const isActive =
              to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
            return (
              <Link key={to} to={to} style={{ textDecoration: 'none' }}>
                <HStack
                  px="3"
                  py="2"
                  borderRadius="6px"
                  bg={isActive ? '#E6F4F1' : 'transparent'}
                  color={isActive ? '#0F766E' : '#334155'}
                  fontWeight={isActive ? '600' : '500'}
                  fontSize="sm"
                  transition="background-color 0.12s ease"
                  _hover={{
                    bg: isActive ? '#E6F4F1' : '#EEF2F6',
                    color: isActive ? '#0F766E' : '#0F172A',
                  }}
                >
                  <Icon size={16} strokeWidth={isActive ? 2.2 : 1.8} />
                  <Text>{label}</Text>
                </HStack>
              </Link>
            );
          })}
        </VStack>

        {session && (
          <Box px="4" py="3.5" borderTop="1px solid #E2E8F0">
            <HStack justify="space-between" mb="1">
              <Box overflow="hidden">
                <HStack gap="1.5">
                  <Text fontSize="sm" fontWeight="600" color="#0F172A" truncate>
                    {session.user.username}
                  </Text>
                  <Badge
                    size="xs"
                    colorPalette={session.user.role === 'admin' ? 'teal' : 'blue'}
                    variant="subtle"
                  >
                    {session.user.role}
                  </Badge>
                  {session.user.mfa_enabled && (
                    <Badge size="xs" colorPalette="green" variant="subtle">
                      MFA
                    </Badge>
                  )}
                </HStack>
              </Box>
              <Button
                id="logout-button"
                size="xs"
                variant="ghost"
                color="#475569"
                onClick={handleLogout}
                title="ログアウト (セッション破棄)"
              >
                <LogOut size={14} />
              </Button>
            </HStack>
            <Text fontSize="11px" color="#64748B" className="mono">
              Idle Exp: {new Date(session.idle_expires_at).toLocaleTimeString('ja-JP')}
            </Text>
          </Box>
        )}
      </Box>

      {/* Flat white main workspace */}
      <Box as="main" flex="1" minW="0" px={{ base: '6', lg: '10' }} py={{ base: '6', lg: '8' }}>
        <Box maxW="1160px" mx="auto">
          {children}
        </Box>
      </Box>
    </Flex>
  );
}
