import { useEffect } from 'react';
import { createRootRoute, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { Center, Spinner, Text, VStack } from '@chakra-ui/react';
import { useAuth } from '../context/AuthContext';
import { Layout } from '../components/Layout';

export const Route = createRootRoute({
  component: RootComponent,
});

function RootComponent() {
  const { session, loading } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();

  const isLoginPage = pathname === '/login';

  useEffect(() => {
    if (!loading) {
      if (!session && !isLoginPage) {
        void navigate({ to: '/login', replace: true });
      } else if (session && isLoginPage) {
        void navigate({ to: '/', replace: true });
      }
    }
  }, [loading, session, isLoginPage, navigate]);

  if (loading) {
    return (
      <Center minH="100vh" bg="app.bg.subtle">
        <VStack gap="3">
          <Spinner size="lg" color="app.accent" />
          <Text fontSize="sm" color="app.fg.subtle">
            セッションを検証しています...
          </Text>
        </VStack>
      </Center>
    );
  }

  if (isLoginPage) {
    return <Outlet />;
  }

  if (!session) {
    return null;
  }

  return (
    <Layout>
      <Outlet />
    </Layout>
  );
}
