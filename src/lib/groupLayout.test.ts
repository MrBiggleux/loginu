import { describe, expect, it } from 'vitest';
import type { ViewTab } from '../store/views';
import { toSpans } from './groupLayout';

const group = (value: string, count: number) => ({ value, count, values: 1, first: 0 });

describe('plages de lignes affichées', () => {
  it('passent telles quelles sans regroupement', () => {
    const tab = { grouping: null } as ViewTab;
    expect(toSpans(tab, [[2, 4]])).toEqual([{ start: 2, end: 5 }]);
  });

  it('sont découpées par groupe, sans les en-têtes ni les groupes repliés', () => {
    // a (3 lignes, déplié) : 0 en-tête, 1-3 ; b (2, replié) : 4 ; c (2, déplié) : 5 en-tête, 6-7.
    const tab = {
      grouping: { column: 'level', order: 'count' },
      groups: [group('a', 3), group('b', 2), group('c', 2)],
      groupFold: { open: true, except: ['b'] },
    } as unknown as ViewTab;
    expect(toSpans(tab, [[2, 7]])).toEqual([
      { group: 0, start: 1, end: 3 },
      { group: 2, start: 0, end: 2 },
    ]);
    expect(toSpans(tab, [[0, 0]])).toEqual([]);
  });
});
