import { describe, expect, it } from 'vitest';
import { durationRatio, durationTone, formatDuration } from './spans';

describe('durée des spans', () => {
  it('s’affiche dans l’unité adaptée', () => {
    expect(formatDuration('0.421', 'fr-FR')).toBe('0,42 ms');
    expect(formatDuration('34.56', 'fr-FR')).toBe('34,6 ms');
    expect(formatDuration('182.456', 'en-US')).toBe('182 ms');
    expect(formatDuration('1240', 'en-US')).toBe('1.24 s');
    expect(formatDuration('125000', 'en-US')).toBe('2 min 05 s');
    expect(formatDuration('', 'fr-FR')).toBeNull();
    expect(formatDuration('lent', 'fr-FR')).toBeNull();
  });

  it('se lit sur une barre logarithmique et une teinte', () => {
    expect(durationRatio(1)).toBe(0);
    expect(durationRatio(100)).toBe(0.5);
    expect(durationRatio(60_000)).toBe(1);
    expect([durationTone(120), durationTone(800), durationTone(3000)]).toEqual([
      'fast',
      'slow',
      'very-slow',
    ]);
  });
});
