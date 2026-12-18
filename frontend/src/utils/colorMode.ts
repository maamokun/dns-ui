import { useSyncExternalStore } from 'react';

const COLOR_MODE_KEY = 'pdns_color_mode'; // also read by the inline script in index.html
const listeners = new Set<() => void>();

const isDark = () => document.documentElement.classList.contains('dark');

function setDark(next: boolean) {
  const root = document.documentElement;
  root.classList.toggle('dark', next);
  root.classList.toggle('light', !next);
  root.style.colorScheme = next ? 'dark' : 'light';
  try {
    localStorage.setItem(COLOR_MODE_KEY, next ? 'dark' : 'light');
  } catch {
    // ignore storage errors
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDarkMode() {
  return [useSyncExternalStore(subscribe, isDark), setDark] as const;
}
