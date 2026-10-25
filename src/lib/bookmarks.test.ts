import { describe, expect, it } from 'vitest';
import {
  addBookmark,
  bookmarkTooltip,
  bookmarkAt,
  bookmarkTitle,
  nearest,
  nextRank,
  sortBookmarks,
  type Bookmark,
} from './bookmarks';

const mark = (path: string, line: number, ts: number | null = null): Bookmark => ({
  id: `${path}:${line}`,
  path,
  line,
  index: line - 1,
  label: '',
  note: '',
  color: 'blue',
  ts,
  level: 'INFO',
  preview: `ligne ${line}`,
  createdAt: 0,
});

describe('signets', () => {
  it('ajoute un signet sans jamais retirer celui d’une ligne', () => {
    let list = addBookmark([], mark('a.log', 3));
    expect(bookmarkAt(list, 'a.log', 3)).toBeTruthy();
    list = addBookmark(list, mark('b.log', 3));
    const before = list;
    list = addBookmark(list, mark('a.log', 3));
    expect(list).toBe(before);
    expect(list.map((b) => b.path)).toEqual(['a.log', 'b.log']);
  });

  it('montre la note dans l’infobulle', () => {
    expect(bookmarkTooltip({ ...mark('a', 4), label: 'Début' })).toBe('Début');
    expect(bookmarkTooltip({ ...mark('a', 4), note: ' à revoir ' })).toBe('ligne 4\n\nà revoir');
  });

  it('trie par heure et nomme d’après le message', () => {
    const list = sortBookmarks([mark('a', 1, 30), mark('b', 2, null), mark('c', 3, 10)]);
    expect(list.map((b) => b.path)).toEqual(['c', 'a', 'b']);
    expect(bookmarkTitle({ ...mark('a', 4), label: '  ' })).toBe('ligne 4');
    expect(bookmarkTitle({ ...mark('a', 4), label: 'Début du bug' })).toBe('Début du bug');
  });

  it('trouve le signet suivant ou précédent, sans les masqués ni reprendre au début', () => {
    const ranks = [40, null, 10, 25];
    expect(nextRank(ranks, null, 1)).toBe(10);
    expect(nextRank(ranks, null, -1)).toBe(40);
    expect(nextRank(ranks, 10, 1)).toBe(25);
    expect(nextRank(ranks, 40, 1)).toBeNull();
    expect(nextRank(ranks, 25, -1)).toBe(10);
    expect(nextRank([null], 0, 1)).toBeNull();
  });

  it('choisit le plus proche entre signets et erreurs', () => {
    expect(nearest(1, 25, 12, null)).toBe(12);
    expect(nearest(-1, 25, 12, null)).toBe(25);
    expect(nearest(1, null, null)).toBeNull();
  });
});
