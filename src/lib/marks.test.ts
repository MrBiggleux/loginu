import { describe, expect, it } from 'vitest';
import { isMarked, markedLength, normalize, toggleMark } from './marks';

describe('lignes sélectionnées', () => {
  it('fusionne les plages qui se touchent', () => {
    expect(
      normalize([
        [4, 6],
        [1, 2],
        [3, 3],
      ]),
    ).toEqual([[1, 6]]);
    expect(
      normalize([
        [1, 2],
        [4, 4],
      ]),
    ).toEqual([
      [1, 2],
      [4, 4],
    ]);
  });

  it('ajoute et retire une ligne', () => {
    expect(toggleMark([[1, 3]], 5)).toEqual([
      [1, 3],
      [5, 5],
    ]);
    expect(toggleMark([[1, 3]], 4)).toEqual([[1, 4]]);
    expect(toggleMark([[1, 5]], 3)).toEqual([
      [1, 2],
      [4, 5],
    ]);
    expect(toggleMark([[2, 2]], 2)).toEqual([]);
  });

  it('compte et teste les lignes', () => {
    expect(
      markedLength([
        [1, 3],
        [7, 7],
      ]),
    ).toBe(4);
    expect(isMarked([[1, 3]], 3)).toBe(true);
    expect(isMarked([[1, 3]], 4)).toBe(false);
  });
});
