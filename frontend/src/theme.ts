import { createSystem, defaultConfig, defineConfig } from '@chakra-ui/react';

const customConfig = defineConfig({
  theme: {
    tokens: {
      fonts: {
        heading: { value: "'IBM Plex Sans', 'Noto Sans JP', -apple-system, sans-serif" },
        body: { value: "'IBM Plex Sans', 'Noto Sans JP', -apple-system, sans-serif" },
        mono: { value: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" },
      },
      colors: {
        brand: {
          50: { value: '#F0FDFA' },
          100: { value: '#CCFBF1' },
          200: { value: '#99F6E4' },
          300: { value: '#5EEAD4' },
          400: { value: '#2DD4BF' },
          500: { value: '#0D9488' },
          600: { value: '#0F766E' },
          700: { value: '#115E59' },
          800: { value: '#134E4A' },
          900: { value: '#042F2E' },
        },
      },
    },
  },
  globalCss: {
    'html, body': {
      bg: '#FFFFFF',
      color: '#0F172A',
      fontFamily: "'IBM Plex Sans', 'Noto Sans JP', -apple-system, sans-serif",
    },
  },
});

export const system = createSystem(defaultConfig, customConfig);
