import { useLayoutEffect, useSyncExternalStore } from 'react';
import { textOn } from '../lib/color';
import { THEMES, themeFor, type ThemeKind } from '../lib/themes';
import { FONT_STACKS, ROW_HEIGHT_FACTOR, useSettings } from '../store/settings';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
/** Contraste élevé demandé par le système (Windows : aussi `forced-colors`). */
const contrastQuery = window.matchMedia('(prefers-contrast: more), (forced-colors: active)');

/**
 * Suit une préférence du système (astuce React : `useSyncExternalStore` pour une source
 * externe : React relit `matches` à chaque changement signalé).
 */
function useMediaQuery(query: MediaQueryList) {
  return useSyncExternalStore(
    (notify) => {
      query.addEventListener('change', notify);
      return () => query.removeEventListener('change', notify);
    },
    () => query.matches,
  );
}

const useSystemDark = () => useMediaQuery(darkQuery);

/** Contraste élevé demandé par le système (pour le signaler dans les réglages). */
export const useSystemHighContrast = () => useMediaQuery(contrastQuery);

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
  const { lightTheme, darkTheme, accent, fontSize, fontFamily, density, followSystemContrast } =
    useSettings();
  const kind = useThemeKind();
  const highContrast = useSystemHighContrast() && followSystemContrast;
  const palette = themeFor(kind, kind === 'dark' ? darkTheme : lightTheme, highContrast);

  // Avant l'affichage (astuce React : `useLayoutEffect`), pour ne jamais montrer un
  // instant l'ancien thème.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.kind = kind;
    root.dataset.palette = palette;
    // Accent choisi : texte posé dessus calculé pour rester lisible (sinon celui du thème).
    // Un thème à contraste élevé garde le sien, choisi pour ses contrastes.
    const custom = accent && !THEMES.find((t) => t.id === palette)?.highContrast;
    if (custom) {
      root.style.setProperty('--accent', accent);
      root.style.setProperty('--on-accent', textOn(accent));
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--on-accent');
    }
    root.style.setProperty('--log-size', `${fontSize}px`);
    root.style.setProperty('--font-log', FONT_STACKS[fontFamily] ?? FONT_STACKS.system);
    root.style.setProperty('--row-height', `${rowHeight(fontSize, density)}px`);
  }, [kind, palette, accent, fontSize, fontFamily, density]);

  return kind;
}

export const rowHeight = (fontSize: number, density: keyof typeof ROW_HEIGHT_FACTOR) =>
  Math.round(fontSize * ROW_HEIGHT_FACTOR[density]);
