import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { TanStackRouterVite } from '@tanstack/router-plugin/vite';
import { mockApi } from './mock/mockApi.ts';

export default defineConfig(({ mode }) => ({
  plugins: [
    TanStackRouterVite({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    mode === 'mock' && mockApi(),
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy:
      mode === 'mock'
        ? undefined
        : {
            '/api': {
              target: 'http://127.0.0.1:8080',
              changeOrigin: true,
            },
          },
  },
}));
