import { describe, expect, it } from 'vitest';
import { formatOffset } from './text';

describe('textes', () => {
  it('formate un décalage signé', () => {
    expect(formatOffset(0, 'fr-FR')).toBe('0');
    expect(formatOffset(350, 'fr-FR')).toBe('+350 ms');
    expect(formatOffset(-2_400, 'fr-FR')).toBe('−2,4 s');
    expect(formatOffset(12_345, 'en-US')).toBe('+12.3 s');
  });
});
