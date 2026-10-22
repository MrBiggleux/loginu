import { describe, expect, it } from 'vitest';
import { dropIndex, mergeOrder, moveColumn, orderColumns } from './columnOrder';

describe('ordre des colonnes', () => {
  const natural = ['timestamp', 'level', 'thread', 'logger', 'message'];

  it('applique l’ordre enregistré, les nouvelles colonnes à leur place naturelle', () => {
    expect(orderColumns(natural, [])).toEqual(natural);
    expect(orderColumns(natural, ['message', 'timestamp', 'level', 'logger'])).toEqual([
      'message',
      'timestamp',
      'level',
      'thread',
      'logger',
    ]);
    // Colonne enregistrée absente de la vue : ignorée.
    expect(orderColumns(['a', 'b'], ['zz', 'b', 'a'])).toEqual(['b', 'a']);
    expect(orderColumns(['new', 'a', 'b'], ['b', 'a'])).toEqual(['new', 'b', 'a']);
  });

  it('déplace une colonne et garde la place des colonnes masquées', () => {
    expect(moveColumn(natural, 'message', 1)).toEqual([
      'timestamp',
      'message',
      'level',
      'thread',
      'logger',
    ]);
    expect(moveColumn(natural, 'absent', 0)).toBe(natural);
    expect(mergeOrder(['a', 'hidden', 'b', 'c'], ['c', 'a', 'b'])).toEqual([
      'c',
      'a',
      'hidden',
      'b',
    ]);
  });

  it('trouve le rang de dépôt selon le pointeur', () => {
    const rects = [
      { left: 0, width: 100 },
      { left: 100, width: 100 },
    ];
    expect(dropIndex(10, rects)).toBe(0);
    expect(dropIndex(160, rects)).toBe(2);
    expect(dropIndex(140, rects)).toBe(1);
  });
});
