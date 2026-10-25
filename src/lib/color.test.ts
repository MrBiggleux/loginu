import { describe, expect, it } from 'vitest';
import { contrastRatio, DARK_ON_ACCENT, luminance, textOn } from './color';

describe('color', () => {
  it('calcule la luminance et le contraste WCAG', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#ffffff')).toBeCloseTo(1);
    expect(luminance('bleu')).toBeNull();
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21);
    // Sarcelle de l'icône : trop claire pour du texte blanc (AA demande 4,5).
    expect(contrastRatio('#22b3c9', '#ffffff')!).toBeLessThan(3);
    expect(contrastRatio('#0f7a8f', '#ffffff')!).toBeGreaterThanOrEqual(4.5);
  });

  it('choisit le texte le plus lisible sur un accent', () => {
    expect(textOn('#22b3c9')).toBe(DARK_ON_ACCENT);
    expect(textOn('#3ff0ff')).toBe(DARK_ON_ACCENT);
    expect(textOn('#0f7a8f')).toBe('#ffffff');
    expect(textOn('#7c5cff')).toBe('#ffffff');
    expect(textOn('#0040b0')).toBe('#ffffff');
    expect(textOn('#f59e0b')).toBe(DARK_ON_ACCENT);
  });
});
