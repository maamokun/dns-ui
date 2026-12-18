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
    // App palette. Light values match the original hardcoded colors; dark values apply under html.dark.
    semanticTokens: {
      colors: {
        // Chakra's own surfaces (tables, dialogs): keep its light values, match the app palette in dark.
        bg: {
          DEFAULT: { value: { _light: '{colors.white}', _dark: '#0B1120' } },
          panel: { value: { _light: '{colors.white}', _dark: '#111827' } },
        },
        app: {
          fg: {
            DEFAULT: { value: { _light: '#0F172A', _dark: '#F1F5F9' } },
            secondary: { value: { _light: '#334155', _dark: '#CBD5E1' } },
            muted: { value: { _light: '#475569', _dark: '#A8B3C4' } },
            subtle: { value: { _light: '#64748B', _dark: '#8B98AB' } },
            faint: { value: { _light: '#94A3B8', _dark: '#64748B' } },
          },
          accent: { value: { _light: '#0F766E', _dark: '#2DD4BF' } },
          danger: { value: { _light: '#991B1B', _dark: '#FCA5A5' } },
          success: { value: { _light: '#166534', _dark: '#86EFAC' } },
          warning: { value: { _light: '#92400E', _dark: '#FCD34D' } },
          bg: {
            DEFAULT: { value: { _light: '#FFFFFF', _dark: '#0B1120' } },
            subtle: { value: { _light: '#F8FAFC', _dark: '#111827' } },
            hover: { value: { _light: '#EEF2F6', _dark: '#1E293B' } },
            accent: { value: { _light: '#E6F4F1', _dark: '#0F2F2C' } },
            danger: { value: { _light: '#FEF2F2', _dark: '#2A1215' } },
            success: { value: { _light: '#F0FDF4', _dark: '#0F2A1A' } },
            warning: { value: { _light: '#FFFBEB', _dark: '#2A2008' } },
          },
          border: {
            DEFAULT: { value: { _light: '#E2E8F0', _dark: '#1E293B' } },
            strong: { value: { _light: '#CBD5E1', _dark: '#334155' } },
            accent: { value: { _light: '#99F6E4', _dark: '#115E59' } },
            warning: { value: { _light: '#FDE68A', _dark: '#78350F' } },
          },
        },
      },
    },
  },
  globalCss: {
    'html, body': {
      bg: 'app.bg',
      color: 'app.fg',
      fontFamily: "'IBM Plex Sans', 'Noto Sans JP', -apple-system, sans-serif",
    },
  },
});

export const system = createSystem(defaultConfig, customConfig);
