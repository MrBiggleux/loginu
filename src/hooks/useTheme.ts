import { useLayoutEffect, useSyncExternalStore } from 'react';
import { themeFor, type ThemeKind } from '../lib/themes';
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

/** Famille affichée : celle du mode choisi, ou celle du système. */
export function useThemeKind(): ThemeKind {
  const theme = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

/**
 * Applique les réglages d'apparence sur `<html>` : thème (`data-palette`, `data-kind`, voir
 * styles/themes.css) et variables CSS. Renvoie la famille affichée (clair ou sombre).
 */
export function useTheme(): ThemeKind {
  const { lightTheme, darkTheme, accent, fontSize, fontFamily, density } = useSettings();
  const kind = useThemeKind();
  const palette = themeFor(kind, kind === 'dark' ? darkTheme : lightTheme);

  // Avant l'affichage (astuce React : `useLayoutEffect`), pour ne jamais montrer un
  // instant l'ancien thème.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.kind = kind;
    root.dataset.palette = palette;
    if (accent) root.style.setProperty('--accent', accent);
    else root.style.removeProperty('--accent');
    root.style.setProperty('--log-size', `${fontSize}px`);
    root.style.setProperty('--font-log', FONT_STACKS[fontFamily] ?? FONT_STACKS.system);
    root.style.setProperty('--row-height', `${rowHeight(fontSize, density)}px`);
  }, [kind, palette, accent, fontSize, fontFamily, density]);

  return kind;
}

export const rowHeight = (fontSize: number, density: keyof typeof ROW_HEIGHT_FACTOR) =>
  Math.round(fontSize * ROW_HEIGHT_FACTOR[density]);
