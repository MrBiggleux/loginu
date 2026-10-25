// Signets : des lignes marquées dans les logs, comme des points d'arrêt, listées dans le
// panneau Signets. Fonctions pures, testées à part (`bookmarks.test.ts`).

/** Couleurs des signets : celles des groupes d'onglets (variables `--tg-*` des thèmes). */
export const BOOKMARK_COLORS = [
  'blue',
  'red',
  'yellow',
  'green',
  'purple',
  'orange',
  'pink',
  'cyan',
  'grey',
] as const;
export type BookmarkColor = (typeof BOOKMARK_COLORS)[number];

/**
 * Un signet : l'évènement désigné par son fichier et sa ligne (stables d'une session à
 * l'autre, même si la vue change de sources ou d'ordre), et son index dans la source.
 */
export interface Bookmark {
  id: string;
  /** Chemin de la source (fichier, flux `stream://…`). */
  path: string;
  /** Première ligne de l'évènement dans le fichier. */
  line: number;
  /** Index de l'évènement dans sa source, pour le retrouver sans relire le fichier. */
  index: number;
  /** Nom choisi ; vide : le début du message. */
  label: string;
  note: string;
  color: BookmarkColor;
  /** Heure de l'évènement (ms UTC), pour l'afficher et trier. */
  ts: number | null;
  level: string;
  /** Début du message, gardé pour la liste. */
  preview: string;
  createdAt: number;
}

/** Signet d'une ligne (même fichier, même ligne), s'il y en a un. */
export const bookmarkAt = (bookmarks: Bookmark[], path: string, line: number) =>
  bookmarks.find((b) => b.path === path && b.line === line);

/**
 * Ajoute le signet, sauf si la ligne en a déjà un (liste inchangée). La grille ne fait que
 * poser des signets : on ne les retire que du panneau Signets, pour ne pas en perdre un
 * (et sa note) d'un clic malheureux dans la marge.
 */
export function addBookmark(bookmarks: Bookmark[], bookmark: Bookmark): Bookmark[] {
  return bookmarkAt(bookmarks, bookmark.path, bookmark.line) ? bookmarks : [...bookmarks, bookmark];
}

/** Infobulle d'un signet : son nom, puis sa note s'il y en a une. */
export function bookmarkTooltip(bookmark: Bookmark) {
  const note = bookmark.note.trim();
  return note ? `${bookmarkTitle(bookmark)}\n\n${note}` : bookmarkTitle(bookmark);
}

/** Ordre de la liste : par heure de l'évènement, puis par fichier et ligne. */
export const sortBookmarks = (bookmarks: Bookmark[]) =>
  [...bookmarks].sort(
    (a, b) =>
      (a.ts ?? Infinity) - (b.ts ?? Infinity) || a.path.localeCompare(b.path) || a.line - b.line,
  );

/**
 * Rang suivant (`direction` 1) ou précédent (-1) parmi `ranks` (rangs affichés ; `null` :
 * masqué par les filtres), strictement après (ou avant) `current` ; sans `current`, le
 * premier (ou le dernier). Ne reprend pas au début : voir `nearest`.
 */
export function nextRank(
  ranks: (number | null)[],
  current: number | null,
  direction: 1 | -1,
): number | null {
  const shown = ranks.filter(
    (r): r is number =>
      r !== null && (current === null || (direction === 1 ? r > current : r < current)),
  );
  return nearest(direction, ...shown);
}

/** Le plus proche dans le sens du parcours : le plus petit rang en avant, le plus grand en arrière. */
export function nearest(direction: 1 | -1, ...ranks: (number | null)[]): number | null {
  const shown = ranks.filter((r): r is number => r !== null);
  if (shown.length === 0) return null;
  return direction === 1 ? Math.min(...shown) : Math.max(...shown);
}

/** Niveau et début du message d'une ligne (colonnes `level` et `message`), pour les listes. */
export function rowSummary(columns: { name: string }[], cells: string[]) {
  const cell = (name: string) => cells[columns.findIndex((c) => c.name === name)] ?? '';
  const text = cell('message') || cells.find((c) => c.trim()) || '';
  return { level: cell('level'), preview: text.split('\n')[0].slice(0, 200) };
}

/** Libellé affiché : le nom choisi, sinon le début du message. */
export const bookmarkTitle = (b: Bookmark) => b.label.trim() || b.preview || `#${b.line}`;
