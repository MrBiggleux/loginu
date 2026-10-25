/**
 * Contraste des couleurs (WCAG 2) : texte lisible posé sur l'accent choisi dans les
 * réglages (les palettes de styles/themes.css fixent le leur, `--on-accent`).
 */

/** Luminance relative d'une couleur `#rrggbb` (0 : noir, 1 : blanc), `null` si invalide. */
export function luminance(hex: string): number | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(match[1].slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapport de contraste entre deux couleurs (1 à 21), `null` si l'une est invalide. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Texte foncé posé sur un accent clair. */
export const DARK_ON_ACCENT = '#0b1215';

/**
 * Texte posé sur `background` : blanc, comme d'habitude sur une couleur saturée, tant qu'il
 * atteint 3:1 (seuil WCAG des composants) ou reste plus lisible que le foncé ; sinon foncé
 * (accent clair : sarcelle de l'icône, jaune, vert, cyan…).
 */
export function textOn(background: string): string {
  const white = contrastRatio(background, '#ffffff') ?? 21;
  const dark = contrastRatio(background, DARK_ON_ACCENT) ?? 0;
  return white >= 3 || white >= dark ? '#ffffff' : DARK_ON_ACCENT;
}
