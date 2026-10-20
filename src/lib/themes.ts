// Thèmes de l'application : la liste ; les couleurs sont dans styles/themes.css.

export type ThemeKind = 'light' | 'dark';

export interface ThemeInfo {
  id: string;
  kind: ThemeKind;
  /** Nom propre (Darcula, Nord…) ; sinon traduit (`settings.theme.palettes.<id>`). */
  name?: string;
}

export const THEMES: ThemeInfo[] = [
  { id: 'loggy-dark', kind: 'dark' },
  { id: 'darcula', kind: 'dark', name: 'Darcula' },
  { id: 'one-dark', kind: 'dark', name: 'One Dark' },
  { id: 'nord', kind: 'dark', name: 'Nord' },
  { id: 'solarized-dark', kind: 'dark' },
  { id: 'github-dark', kind: 'dark' },
  { id: 'loggy-light', kind: 'light' },
  { id: 'intellij-light', kind: 'light' },
  { id: 'github-light', kind: 'light' },
  { id: 'solarized-light', kind: 'light' },
];

export const DEFAULT_THEMES: Record<ThemeKind, string> = {
  dark: 'loggy-dark',
  light: 'loggy-light',
};

/** Thème de cette famille : celui choisi s'il existe (et est de la bonne famille). */
export function themeFor(kind: ThemeKind, id: string | undefined) {
  const theme = THEMES.find((t) => t.id === id);
  return theme?.kind === kind ? theme.id : DEFAULT_THEMES[kind];
}
