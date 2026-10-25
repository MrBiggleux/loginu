import { describe, expect, it } from 'vitest';
import { THEMES, themeFor } from './themes';

describe('themeFor', () => {
  it('garde le thème choisi de la bonne famille', () => {
    expect(themeFor('dark', 'nord')).toBe('nord');
    expect(themeFor('dark', 'github-light')).toBe('loggy-dark');
    expect(themeFor('light', undefined)).toBe('loggy-light');
  });

  it('passe au contraste élevé quand le système le demande', () => {
    expect(themeFor('dark', 'nord', true)).toBe('contrast-dark');
    expect(themeFor('light', 'github-light', true)).toBe('contrast-light');
    // Déjà choisi : gardé.
    expect(themeFor('light', 'contrast-light', true)).toBe('contrast-light');
  });

  it('propose un thème à contraste élevé dans chaque famille', () => {
    const kinds = THEMES.filter((t) => t.highContrast).map((t) => t.kind);
    expect(kinds.sort()).toEqual(['dark', 'light']);
  });
});
