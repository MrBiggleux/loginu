import { describe, expect, it } from 'vitest';
import {
  defaultSort,
  effectiveSort,
  followEdge,
  isNewestFirst,
  newRows,
  nextSort,
  shiftRanges,
  sortIndicator,
} from './sort';

describe('tri de la grille', () => {
  it('tri par défaut selon le réglage « plus récents en haut »', () => {
    expect(defaultSort(false)).toBeNull();
    expect(defaultSort(true)).toEqual({ column: 'timestamp', descending: true });
    expect(isNewestFirst(defaultSort(true))).toBe(true);
    expect(isNewestFirst({ column: 'level', descending: true })).toBe(false);
  });

  it('un clic change le sens de la colonne triée, ou trie une autre colonne', () => {
    expect(nextSort(null, 'timestamp')).toEqual({ column: 'timestamp', descending: true });
    expect(nextSort({ column: '', descending: true }, 'timestamp')).toEqual({
      column: 'timestamp',
      descending: false,
    });
    expect(nextSort(null, 'level')).toEqual({ column: 'level', descending: false });
    expect(nextSort({ column: 'level', descending: false }, 'level')).toEqual({
      column: 'level',
      descending: true,
    });
    expect(effectiveSort(undefined)).toEqual({ column: 'timestamp', descending: false });
    expect(sortIndicator(null)).toBeNull();
  });

  it('les lignes ajoutées arrivent en tête ou en fin de grille', () => {
    expect(newRows(null, 10, 13)).toEqual([10, 13]);
    expect(newRows({ column: 'timestamp', descending: true }, 10, 13)).toEqual([0, 3]);
    expect(newRows({ column: 'message', descending: false }, 10, 13)).toBeNull();
    expect(newRows(null, 10, 10)).toBeNull();
    expect(followEdge({ column: '', descending: true })).toBe('top');
    expect(followEdge(null)).toBe('bottom');
    expect(shiftRanges([[1, 2]], 3)).toEqual([[4, 5]]);
  });
});
