import { describe, expect, it } from 'vitest';
import { added, appendNotification, relativeTime, type AppNotification } from './notifications';

describe('centre de notifications', () => {
  it('ajoute en tête, réunit les répétitions et borne l’historique', () => {
    let list: AppNotification[] = [];
    list = appendNotification(
      list,
      { kind: 'error', source: 'ingest', error: { code: 'x' } },
      'a',
      1,
    );
    list = appendNotification(
      list,
      { kind: 'error', source: 'ingest', error: { code: 'x' } },
      'b',
      2,
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'a', at: 2, count: 2, read: false });
    list = appendNotification(
      list,
      { kind: 'error', source: 'app', error: new Error('boom') },
      'c',
      3,
    );
    expect(list[0].error).toBe('boom');
    list = appendNotification(list, { kind: 'info', source: 'app', error: 'z' }, 'd', 4, 2);
    expect(list.map((n) => n.id)).toEqual(['d', 'c']);
  });

  it('écrit le moment de façon relative', () => {
    const now = new Date(2026, 9, 21, 15, 0).getTime();
    expect(relativeTime(now - 10_000, now, 'fr', 'à l’instant')).toBe('à l’instant');
    // Intl sépare par des espaces insécables.
    expect(relativeTime(now - 5 * 60_000, now, 'fr', '').replace(/\s/g, ' ')).toBe('il y a 5 min');
    expect(relativeTime(now - 8 * 3600_000, now, 'fr', '')).toBe('07:00');
    expect(relativeTime(now - 26 * 3600_000, now, 'en', '')).toMatch(/10\/20\/26/);
  });

  it('repère les éléments apparus', () => {
    expect(added([{ n: 'a' }], [{ n: 'a' }, { n: 'b' }], (x) => x.n)).toEqual([{ n: 'b' }]);
  });
});
