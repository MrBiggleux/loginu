// Thèmes de l'application : la liste ; les couleurs sont dans styles/themes.css.

export type ThemeKind = 'light' | 'dark';

export interface ThemeInfo {
  id: string;
  kind: ThemeKind;
  /** Nom propre (Darcula, Nord…) ; sinon traduit (`settings.theme.palettes.<id>`). */
  name?: string;
  /** Contraste élevé (accessibilité) : choisi aussi quand le système le demande. */
  highContrast?: boolean;
}

export const THEMES: ThemeInfo[] = [
  { id: 'loggy-dark', kind: 'dark' },
  { id: 'darcula', kind: 'dark', name: 'Darcula' },
  { id: 'one-dark', kind: 'dark', name: 'One Dark' },
  { id: 'nord', kind: 'dark', name: 'Nord' },
  { id: 'solarized-dark', kind: 'dark' },
  { id: 'github-dark', kind: 'dark' },
  { id: 'contrast-dark', kind: 'dark', highContrast: true },
  { id: 'loggy-light', kind: 'light' },
  { id: 'intellij-light', kind: 'light' },
  { id: 'github-light', kind: 'light' },
  { id: 'solarized-light', kind: 'light' },
  { id: 'contrast-light', kind: 'light', highContrast: true },
];

export const DEFAULT_THEMES: Record<ThemeKind, string> = {
  dark: 'loggy-dark',
  light: 'loggy-light',
};

/** Thèmes à contraste élevé, par famille. */
export const HIGH_CONTRAST_THEMES: Record<ThemeKind, string> = {
  dark: 'contrast-dark',
  light: 'contrast-light',
};

/**
 * Thème de cette famille : celui choisi s'il existe (et est de la bonne famille). Quand le
 * système demande plus de contraste (`highContrast`), le thème à contraste élevé de la famille,
 * sauf si un thème à contraste élevé est déjà choisi.
 */
export function themeFor(kind: ThemeKind, id: string | undefined, highContrast = false) {
  const theme = THEMES.find((t) => t.id === id);
  const chosen = theme?.kind === kind ? theme : null;
  if (highContrast && !chosen?.highContrast) return HIGH_CONTRAST_THEMES[kind];
  return chosen?.id ?? DEFAULT_THEMES[kind];
}
