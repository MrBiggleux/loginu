// Tri de la grille : sens, colonne affichée, rangs des lignes ajoutées en mode suivi.
// Fonctions pures, testées à part (`sort.test.ts`). Le tri lui-même est fait par le moteur
// (`crates/loginu-core/src/sort.rs`).

import type { SortSpec } from './types';

/** Colonne de l'ordre chronologique de la vue (le tri « naturel »). */
export const TIME_SORT_COLUMN = 'timestamp';

/** Tri par défaut d'un nouvel onglet : les plus récents en haut, ou l'ordre de la vue. */
export const defaultSort = (newestFirst: boolean): SortSpec | null =>
  newestFirst ? { column: TIME_SORT_COLUMN, descending: true } : null;

/** Tri chronologique (ordre de la vue), éventuellement inversé, plutôt que par colonne. */
export const isTimeSort = (sort: SortSpec | null | undefined) =>
  !sort || !sort.column || sort.column === TIME_SORT_COLUMN;

/** Les plus récents en haut : les lignes ajoutées arrivent en tête de grille. */
export const isNewestFirst = (sort: SortSpec | null | undefined) =>
  isTimeSort(sort) && !!sort?.descending;

/** Colonne triée et sens (l'absence de tri est l'ordre chronologique croissant). */
export const effectiveSort = (sort: SortSpec | null | undefined): SortSpec =>
  isTimeSort(sort)
    ? { column: TIME_SORT_COLUMN, descending: !!sort?.descending }
    : (sort as SortSpec);

/**
 * Clic sur un en-tête : la colonne déjà triée change de sens, une autre est triée par
 * ordre croissant (l'horodatage par ordre décroissant : les plus récents en haut).
 */
export function nextSort(current: SortSpec | null | undefined, column: string): SortSpec {
  const now = effectiveSort(current);
  if (now.column === column) return { column, descending: !now.descending };
  return { column, descending: column === TIME_SORT_COLUMN };
}

/** Colonne qui porte la flèche de tri (`null` : ordre de la vue, sans indication). */
export const sortIndicator = (sort: SortSpec | null | undefined) =>
  sort ? effectiveSort(sort) : null;

/** Le bord de la grille où arrivent les nouvelles lignes, suivi par le mode « Suivre ». */
export const followEdge = (sort: SortSpec | null | undefined): 'top' | 'bottom' =>
  sort?.descending ? 'top' : 'bottom';

/**
 * Rangs `[début, fin)` des lignes arrivées quand la vue passe de `before` à `after` lignes
 * (animées à l'affichage) : à la fin, ou en tête pour les plus récents en haut. Trié par
 * colonne, elles sont dispersées : `null`.
 */
export function newRows(
  sort: SortSpec | null | undefined,
  before: number,
  after: number,
): [number, number] | null {
  if (after <= before) return null;
  if (!isTimeSort(sort)) return null;
  return isNewestFirst(sort) ? [0, after - before] : [before, after];
}

/** Plages de lignes décalées de `delta` rangs (lignes arrivées en tête de grille). */
export const shiftRanges = (ranges: [number, number][], delta: number): [number, number][] =>
  ranges.map(([a, b]) => [a + delta, b + delta]);
