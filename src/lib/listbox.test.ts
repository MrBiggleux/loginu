import { describe, expect, it } from 'vitest';
import { edgeEnabled, filterSuggestions, fold, nextEnabled, typeAhead } from './listbox';

describe('fold', () => {
  it('ignore la casse et les accents', () => {
    expect(fold('Développement')).toBe('developpement');
  });
});

describe('nextEnabled', () => {
  const enabled = [true, false, true, true];
  it('saute les entrées désactivées', () => {
    expect(nextEnabled(enabled, 0, 1)).toBe(2);
    expect(nextEnabled(enabled, 2, -1)).toBe(0);
  });
  it('boucle aux extrémités', () => {
    expect(nextEnabled(enabled, 3, 1)).toBe(0);
    expect(nextEnabled(enabled, 0, -1)).toBe(3);
  });
  it('part de -1 ou de la longueur pour viser les bords', () => {
    expect(nextEnabled(enabled, -1, 1)).toBe(0);
    expect(nextEnabled(enabled, 4, -1)).toBe(3);
    expect(edgeEnabled([false, true, true, false], 'first')).toBe(1);
    expect(edgeEnabled([false, true, true, false], 'last')).toBe(2);
  });
  it('renvoie -1 sans entrée activable', () => {
    expect(nextEnabled([false, false], 0, 1)).toBe(-1);
    expect(nextEnabled([], -1, 1)).toBe(-1);
  });
});

describe('typeAhead', () => {
  const labels = ['main', 'master', 'develop', 'Écriture', 'mobile'];
  const all = labels.map(() => true);
  it('trouve la prochaine entrée qui commence par la lettre', () => {
    expect(typeAhead(labels, all, 0, 'm')).toBe(1);
    expect(typeAhead(labels, all, 1, 'm')).toBe(4);
    expect(typeAhead(labels, all, 4, 'm')).toBe(0);
  });
  it('affine avec un mot plus long sans quitter une entrée qui convient', () => {
    expect(typeAhead(labels, all, 1, 'ma')).toBe(1);
    expect(typeAhead(labels, all, 1, 'mai')).toBe(0);
  });
  it('fait défiler les entrées avec une lettre répétée', () => {
    expect(typeAhead(labels, all, 0, 'mm')).toBe(1);
  });
  it('ignore accents, casse et entrées désactivées', () => {
    expect(typeAhead(labels, all, 0, 'ecr')).toBe(3);
    expect(typeAhead(labels, [true, false, true, true, true], 0, 'm')).toBe(4);
    expect(typeAhead(labels, all, 0, 'z')).toBe(-1);
  });
});

describe('filterSuggestions', () => {
  const branches = ['main', 'develop', 'feature/main-menu', 'release/1.0', 'main'];
  it('renvoie tout (sans doublon) pour un texte vide', () => {
    expect(filterSuggestions(branches, '  ')).toEqual([
      'main',
      'develop',
      'feature/main-menu',
      'release/1.0',
    ]);
  });
  it('place les débuts de mot avant les contenus', () => {
    expect(filterSuggestions(branches, 'MAIN')).toEqual(['main', 'feature/main-menu']);
  });
  it('respecte la limite', () => {
    expect(filterSuggestions(branches, 'r', 1)).toEqual(['release/1.0']);
    expect(filterSuggestions(branches, 'r', 2)).toEqual(['release/1.0', 'feature/main-menu']);
  });
});
