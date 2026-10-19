import { useEffect, useSyncExternalStore } from 'react';
import { FONT_STACKS, ROW_HEIGHT_FACTOR, useSettings } from '../store/settings';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/** Suit le thème du système (astuce React : `useSyncExternalStore` pour une source externe). */
function useSystemDark() {
  return useSyncExternalStore(
    (notify) => {
      darkQuery.addEventListener('change', notify);
      return () => darkQuery.removeEventListener('change', notify);
    },
    () => darkQuery.matches,
  );
}

/** Applique les réglages d'apparence sous forme de variables CSS sur `<html>`. */
export function useTheme() {
  const { theme, accent, fontSize, fontFamily, density } = useSettings();
  const systemDark = useSystemDark();
  const resolved = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--log-size', `${fontSize}px`);
    root.style.setProperty('--font-log', FONT_STACKS[fontFamily] ?? FONT_STACKS.system);
    root.style.setProperty('--row-height', `${rowHeight(fontSize, density)}px`);
  }, [resolved, accent, fontSize, fontFamily, density]);

  return resolved;
}

export const rowHeight = (fontSize: number, density: keyof typeof ROW_HEIGHT_FACTOR) =>
  Math.round(fontSize * ROW_HEIGHT_FACTOR[density]);
