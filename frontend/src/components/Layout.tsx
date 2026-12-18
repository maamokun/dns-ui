import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Badge,
  Box,
  Button,
  Flex,
  HStack,
  Portal,
  Select,
  createListCollection,
  Separator,
  Switch,
  Text,
  VStack,
} from '@chakra-ui/react';
import {
  Activity,
  ArrowLeftRight,
  Globe,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useDarkMode } from '../utils/colorMode';

const MANAGE_SERVERS = '__manage_servers__';
const MANAGE_ITEM = { value: MANAGE_SERVERS, label: 'サーバ管理…' };

const NAV_ITEMS = [
  { to: '/', label: '概要・検索', icon: Activity },
  { to: '/zones', label: 'ゾーン管理', icon: Globe },
  { to: '/transfers', label: 'AXFR / IXFR 転送', icon: ArrowLeftRight },
  { to: '/tsig', label: 'TSIG 鍵管理', icon: KeyRound },
  { to: '/security', label: '認証・セッション', icon: ShieldCheck },
] as const;

export function Layout({ children }: { children: React.ReactNode }) {
  const { session, servers, selectedServerId, setSelectedServerId, logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useDarkMode();

  // Item values are server ids; the label is what the trigger shows for the selected server.
  const serverItems = useMemo(
    () => servers.map((srv) => ({ value: srv.id, label: srv.name, server: srv })),
    [servers]
  );
  const serverCollection = useMemo(
    () => createListCollection({ items: [...serverItems, MANAGE_ITEM] }),
    [serverItems]
  );

  // Close mobile drawer whenever route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await logout();
    await navigate({ to: '/login' });
  };

  const renderSidebarBody = (onNavigate?: () => void) => (
    <>
      <Box px="4" pt="3" pb="4">
        <Text
          fontSize="11px"
          fontWeight="600"
          textTransform="uppercase"
          letterSpacing="0.06em"
          color="app.fg.subtle"
          mb="1.5"
        >
          接続先サーバ (PowerDNS 5.1)
        </Text>
        <Select.Root
          size="sm"
          collection={serverCollection}
          value={selectedServerId ? [selectedServerId] : []}
          onValueChange={(e) => {
            const next = e.value[0];
            if (next === MANAGE_SERVERS) {
              onNavigate?.();
              void navigate({ to: '/servers' });
              return; // controlled value: the selected server stays as-is
            }
            if (next) setSelectedServerId(next);
          }}
        >
          <Select.HiddenSelect />
          <Select.Control>
            {/* No custom id: Ark locates the trigger by its own id to position the dropdown. */}
            <Select.Trigger bg="app.bg">
              <Select.ValueText placeholder="未登録" />
            </Select.Trigger>
            <Select.IndicatorGroup>
              <Select.Indicator />
            </Select.IndicatorGroup>
          </Select.Control>
          <Portal>
            <Select.Positioner>
              <Select.Content>
                {serverItems.map((item) => (
                  <Select.Item item={item} key={item.value}>
                    <Box minW="0">
                      <Text truncate>{item.label}</Text>
                      <Text fontSize="11px" color="app.fg.subtle" className="mono" truncate>
                        {item.server.dns_host}:{item.server.dns_port}
                      </Text>
                    </Box>
                    <Select.ItemIndicator />
                  </Select.Item>
                ))}
                {servers.length > 0 && <Separator my="1" />}
                <Select.Item item={MANAGE_ITEM} color="app.accent">
                  <HStack gap="2">
                    <Settings size={14} />
                    <Text>サーバ管理…</Text>
                  </HStack>
                </Select.Item>
              </Select.Content>
            </Select.Positioner>
          </Portal>
        </Select.Root>
      </Box>

      <Separator borderColor="app.border" />

      <VStack as="nav" align="stretch" gap="0.5" p="3" flex="1" overflowY="auto">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
          const isActive =
            to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
          return (
            <Link
              key={to}
              to={to}
              style={{ textDecoration: 'none' }}
              onClick={() => onNavigate?.()}
            >
              <HStack
                px="3"
                py="2.5"
                borderRadius="6px"
                bg={isActive ? 'app.bg.accent' : 'transparent'}
                color={isActive ? 'app.accent' : 'app.fg.secondary'}
                fontWeight={isActive ? '600' : '500'}
                fontSize="sm"
                transition="background-color 0.12s ease"
                _hover={{
                  bg: isActive ? 'app.bg.accent' : 'app.bg.hover',
                  color: isActive ? 'app.accent' : 'app.fg',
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
        <Box px="4" py="3.5" borderTop="1px solid {colors.app.border}">
          <HStack justify="space-between" mb="1">
            <Box overflow="hidden">
              <HStack gap="1.5">
                <Text fontSize="sm" fontWeight="600" color="app.fg" truncate>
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
              id={onNavigate ? 'mobile-logout-button' : 'logout-button'}
              size="xs"
              variant="ghost"
              color="app.fg.muted"
              onClick={handleLogout}
              title="ログアウト (セッション破棄)"
            >
              <LogOut size={14} />
            </Button>
          </HStack>
          <Text fontSize="11px" color="app.fg.subtle" className="mono">
            Idle Exp: {new Date(session.idle_expires_at).toLocaleTimeString('ja-JP')}
          </Text>
        </Box>
      )}

      <Box px="4" py="3" borderTop="1px solid {colors.app.border}">
        <Switch.Root
          size="sm"
          colorPalette="teal"
          width="full"
          justifyContent="space-between"
          checked={darkMode}
          onCheckedChange={(e) => setDarkMode(e.checked)}
        >
          <Switch.Label>
            <HStack gap="2" fontSize="sm" fontWeight="500" color="app.fg.secondary">
              <Moon size={15} />
              <Text>ダークモード</Text>
            </HStack>
          </Switch.Label>
          <Switch.HiddenInput />
          <Switch.Control />
        </Switch.Root>
      </Box>
    </>
  );

  return (
    <Flex minH="100dvh" w="full" maxW="100%" bg="app.bg" direction={{ base: 'column', lg: 'row' }}>
      {/* Mobile / Tablet Top Navigation Bar (< lg) */}
      <Flex
        as="header"
        display={{ base: 'flex', lg: 'none' }}
        align="center"
        justify="space-between"
        px="3"
        h="56px"
        w="full"
        minW="0"
        gap="2"
        bg="app.bg.subtle"
        borderBottom="1px solid {colors.app.border}"
        position="sticky"
        top="0"
        zIndex={30}
      >
        <HStack gap="2" minW="0" flex="1">
          <Button
            id="mobile-menu-toggle"
            size="sm"
            variant="ghost"
            px="2"
            flexShrink={0}
            aria-label="メニューを開く"
            onClick={() => setMobileMenuOpen(true)}
          >
            <Menu size={20} />
          </Button>
          <Flex
            w="28px"
            h="28px"
            flexShrink={0}
            borderRadius="6px"
            bg="#0F766E"
            color="white"
            align="center"
            justify="center"
            fontWeight="700"
            fontSize="11px"
            className="mono"
          >
            DNS
          </Flex>
          <Text fontWeight="700" fontSize="sm" color="app.fg" truncate>
            PowerDNS Control
          </Text>
        </HStack>

        {session && (
          <HStack gap="1.5" flexShrink={0}>
            <Badge size="xs" colorPalette="teal" variant="subtle" maxW="96px" truncate>
              {session.user.username}
            </Badge>
            <Button
              size="xs"
              variant="ghost"
              color="app.fg.muted"
              onClick={handleLogout}
              aria-label="ログアウト"
            >
              <LogOut size={15} />
            </Button>
          </HStack>
        )}
      </Flex>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileMenuOpen && (
        <Box
          display={{ base: 'block', lg: 'none' }}
          position="fixed"
          inset="0"
          zIndex={50}
        >
          <Box
            position="absolute"
            inset="0"
            bg="blackAlpha.400"
            onClick={() => setMobileMenuOpen(false)}
          />
          <Flex
            position="relative"
            w="280px"
            maxW="85vw"
            h="100%"
            bg="app.bg.subtle"
            borderRight="1px solid {colors.app.border}"
            direction="column"
            boxShadow="xl"
          >
            <Flex align="center" justify="space-between" px="4" h="56px" borderBottom="1px solid {colors.app.border}">
              <HStack gap="2">
                <Flex
                  w="26px"
                  h="26px"
                  borderRadius="6px"
                  bg="#0F766E"
                  color="white"
                  align="center"
                  justify="center"
                  fontWeight="700"
                  fontSize="11px"
                  className="mono"
                >
                  DNS
                </Flex>
                <Text fontWeight="700" fontSize="sm" color="app.fg">
                  PowerDNS Control
                </Text>
              </HStack>
              <Button
                id="mobile-menu-close"
                size="xs"
                variant="ghost"
                aria-label="メニューを閉じる"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X size={18} />
              </Button>
            </Flex>
            {renderSidebarBody(() => setMobileMenuOpen(false))}
          </Flex>
        </Box>
      )}

      {/* Desktop Sticky Sidebar (>= lg) */}
      <Box
        as="aside"
        display={{ base: 'none', lg: 'flex' }}
        w="248px"
        flexShrink={0}
        bg="app.bg.subtle"
        borderRight="1px solid {colors.app.border}"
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
              <Text fontWeight="700" fontSize="sm" color="app.fg" lineHeight="1.2">
                PowerDNS Control
              </Text>
              <Text fontSize="11px" color="app.fg.subtle">
                Authoritative v5.1
              </Text>
            </Box>
          </HStack>
        </Box>
        {renderSidebarBody()}
      </Box>

      {/* Main Content */}
      <Box
        as="main"
        flex="1"
        minW="0"
        w="full"
        maxW="100%"
        px={{ base: '4', sm: '6', lg: '10' }}
        py={{ base: '5', lg: '8' }}
      >
        <Box maxW="1160px" mx="auto" w="full" minW="0">
          {children}
        </Box>
      </Box>
    </Flex>
  );
}
