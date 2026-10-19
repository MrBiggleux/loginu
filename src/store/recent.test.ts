import { describe, expect, it } from 'vitest';
import { addRecent, MAX_RECENT, togglePinned, type RecentItem } from './recent';

const file = (path: string, pinned = false): RecentItem => ({
  kind: 'file',
  path,
  at: 0,
  ...(pinned ? { pinned: true } : {}),
});

describe('éléments récents et favoris', () => {
  it('remonte un chemin déjà présent en gardant son état de favori', () => {
    const items = addRecent([file('/a', true), file('/b')], 'file', ['/a'], 5);
    expect(items.map((i) => i.path)).toEqual(['/a', '/b']);
    expect(items[0]).toMatchObject({ at: 5, pinned: true });
  });

  it('ne retire jamais un favori quand la liste est pleine', () => {
    const many = Array.from({ length: MAX_RECENT }, (_, i) => file(`/f${i}`));
    const items = addRecent([...many, file('/fav', true)], 'file', ['/nouveau']);
    expect(items).toHaveLength(MAX_RECENT + 1);
    expect(items.some((i) => i.path === '/fav')).toBe(true);
    expect(items.some((i) => i.path === `/f${MAX_RECENT - 1}`)).toBe(false);
  });

  it('ajoute et retire des favoris', () => {
    const pinned = togglePinned([file('/a'), file('/b')], '/b');
    expect(pinned[1].pinned).toBe(true);
    expect(togglePinned(pinned, '/b')[1]).not.toHaveProperty('pinned');
  });
});
