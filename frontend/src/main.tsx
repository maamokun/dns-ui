import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ChakraProvider } from '@chakra-ui/react';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { Toaster } from 'sonner';
import { SWRConfig } from 'swr';
import { routeTree } from './routeTree.gen';
import { system } from './theme';
import { AuthProvider } from './context/AuthContext';
import { fetcher } from './api/swr';
import { useDarkMode } from './utils/colorMode';
import './index.css';

const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

function AppToaster() {
  const [dark] = useDarkMode();
  return <Toaster position="top-center" richColors closeButton theme={dark ? 'dark' : 'light'} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ChakraProvider value={system}>
      {/* No focus revalidation: pages seed editable forms from fetched data. No retries: matches the old load-once behavior. */}
      <SWRConfig value={{ fetcher, revalidateOnFocus: false, shouldRetryOnError: false }}>
        <AuthProvider>
          <RouterProvider router={router} />
          <AppToaster />
        </AuthProvider>
      </SWRConfig>
    </ChakraProvider>
  </StrictMode>
);
