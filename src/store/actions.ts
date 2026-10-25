import { backend } from '../lib/backend';
import { t } from '../i18n';
import { columnLabel } from '../lib/labels';
import { spanCount, toSpans } from '../lib/groupLayout';
import { nearest, nextRank, rowSummary, type Bookmark, type BookmarkColor } from '../lib/bookmarks';
import { LEVELS_GROUP } from '../lib/rules';
import { uid } from '../lib/text';
import { TEXT_COLUMN, type EntryDetail, type ExportFormat, type LogRow } from '../lib/types';
import { displayedColumns, useSettings } from './settings';
import { useLayout } from './layout';
import { tabTitle, useViews, type Selection, type ViewTab } from './views';

/** Groupe du filtre « Suivre cet identifiant » (un seul à la fois). */
export const CORRELATION_GROUP = 'correlation';

export { LEVELS_GROUP };

/** Ouvre des fichiers dans une nouvelle vue, ou les ajoute à la vue courante. */
export async function openFiles(addToActive = false) {
  const paths = await backend.pickFiles();
  const { activeId, openPaths } = useViews.getState();
  await openPaths(paths, addToActive ? (activeId ?? undefined) : undefined);
}

/** Suit un dossier dans une nouvelle vue, ou dans la vue courante. */
export async function openFolder(addToActive = false) {
  const path = await backend.pickFolder();
  if (!path) return;
  const { activeId, openPaths } = useViews.getState();
  await openPaths([path], addToActive ? (activeId ?? undefined) : undefined);
}

/** Sélectionne un évènement et affiche sa trace dans le panneau Trace. */
export function showTrace(tab: ViewTab, selection: Selection) {
  useViews.getState().select(tab.id, selection);
  // La trace demandée doit être visible : le mode focus masque les panneaux.
  useLayout.getState().setFocus(false);
  useLayout.getState().show('trace');
}

/**
 * Suit un identifiant (de corrélation, de commande…) à travers toutes les sources : les
 * évènements qui le contiennent, propriétés comprises.
 */
export async function followId(tab: ViewTab, value: string) {
  await useViews.getState().addFilters(
    tab.id,
    [
      {
        column: TEXT_COLUMN,
        op: 'contains',
        value,
        values: [],
        caseSensitive: true,
        enabled: true,
        group: CORRELATION_GROUP,
      },
    ],
    CORRELATION_GROUP,
  );
  await useViews.getState().revealSelected(tab.id);
}

/** Ajoute ou retire un niveau du filtre de niveaux de la vue. */
export function toggleLevel(tab: ViewTab, level: string) {
  const selected = new Set(tab.query.filters.find((f) => f.group === LEVELS_GROUP)?.values);
  if (selected.has(level)) selected.delete(level);
  else selected.add(level);
  void useViews.getState().addFilters(
    tab.id,
    selected.size === 0
      ? []
      : [
          {
            column: 'level',
            op: 'in',
            value: '',
            values: [...selected],
            caseSensitive: true,
            enabled: true,
            group: LEVELS_GROUP,
          },
        ],
    LEVELS_GROUP,
  );
}

/** Nombre d'évènements des lignes sélectionnées (Maj / Ctrl + clic). */
export const markedCount = (tab: ViewTab) => spanCount(toSpans(tab, tab.marked));

/**
 * Copie dans le presse-papiers le texte complet des évènements des lignes sélectionnées
 * (ou des plages `ranges` de positions affichées).
 */
export async function copyMarked(tab: ViewTab, ranges: [number, number][] = tab.marked) {
  const spans = toSpans(tab, ranges);
  if (spans.length === 0) return;
  const { toast } = useViews.getState();
  try {
    await navigator.clipboard.writeText(await backend.selectionText(tab.id, spans));
    toast(t('selection.copied', { count: spanCount(spans) }), 'info');
  } catch (error) {
    toast(error);
  }
}

/**
 * Exporte la vue filtrée (ou les lignes sélectionnées) : texte brut, ou CSV des colonnes
 * affichées. Le moteur écrit le fichier lui-même.
 */
export async function exportView(tab: ViewTab, format: ExportFormat, onlyMarked: boolean) {
  const { toast } = useViews.getState();
  const name = tabTitle(tab, t).replace(/[\\/:*?"<>|]+/g, '_');
  const path = await backend.pickSavePath(`${name}.${format === 'csv' ? 'csv' : 'log'}`, format);
  if (!path) return;
  const settings = useSettings.getState();
  // Colonnes affichées, dans l'ordre de la grille.
  const columns = displayedColumns(tab.columns, settings);
  try {
    const count = await backend.exportView(
      tab.id,
      path,
      format,
      columns.map((c) => c.name),
      columns.map((c) => columnLabel(c.name, t)),
      onlyMarked ? toSpans(tab, tab.marked) : null,
    );
    toast(t('export.done', { count }), 'info');
  } catch (error) {
    toast(error);
  }
}

// --- Signets ---------------------------------------------------------------------------

/** Nouveau signet d'un évènement : fichier et ligne, heure, niveau et début du message. */
function newBookmark(
  tab: ViewTab,
  source: number,
  index: number,
  line: number,
  ts: number | null,
  cells: string[],
  color: BookmarkColor = 'blue',
): Bookmark | null {
  const path = tab.sources[source]?.path;
  if (!path) return null;
  const { level, preview } = rowSummary(tab.columns, cells);
  return {
    id: uid(),
    path,
    line,
    index,
    label: '',
    note: '',
    color,
    ts,
    level,
    preview,
    createdAt: Date.now(),
  };
}

/**
 * Pose un signet sur une ligne de la grille (clic dans la marge, menu) ou sur une erreur du
 * panneau Signets (en rouge). Une ligne qui en a déjà un le garde : il ne se retire que du
 * panneau Signets, que l'on affiche alors.
 */
export function addRowBookmark(tab: ViewTab, row: LogRow, color?: BookmarkColor) {
  const bookmark = newBookmark(tab, row.source, row.index, row.line, row.ts, row.cells, color);
  if (bookmark) placeBookmark(tab, bookmark);
}

/** Pose un signet sur l'évènement sélectionné (raccourci, bouton du panneau). */
export async function addSelectedBookmark(tab: ViewTab) {
  if (!tab.selected) return;
  const { source, index } = tab.selected;
  const entry = await backend.getEntry(tab.id, source, index).catch(() => null);
  if (!entry) return;
  const bookmark = newBookmark(tab, source, index, entry.line, entry.ts, entry.fields);
  if (bookmark) placeBookmark(tab, bookmark);
}

function placeBookmark(tab: ViewTab, bookmark: Bookmark) {
  const exists = tab.bookmarks.some((b) => b.path === bookmark.path && b.line === bookmark.line);
  if (exists) useLayout.getState().show('bookmarks');
  else useViews.getState().addBookmark(tab.id, bookmark);
}

/** Évènement d'un signet dans la vue (`null` : source fermée ou fichier raccourci). */
async function bookmarkEntry(tab: ViewTab, bookmark: Bookmark): Promise<EntryDetail | null> {
  const source = tab.sources.findIndex((s) => s.path === bookmark.path);
  if (source < 0) return null;
  const entry = await backend.getEntry(tab.id, source, bookmark.index).catch(() => null);
  // Fichier relu autrement (tronqué, réécrit) : l'index ne désigne plus la même ligne.
  return entry && entry.line === bookmark.line ? entry : null;
}

/** Rangs affichés des signets (`null` : masqué par les filtres ou introuvable). */
export const bookmarkPositions = (tab: ViewTab) =>
  Promise.all(tab.bookmarks.map((b) => bookmarkEntry(tab, b).then((e) => e?.position ?? null)));

/** Sélectionne l'évènement du signet et l'affiche dans la grille. */
export async function goToBookmark(tab: ViewTab, bookmark: Bookmark) {
  const entry = await bookmarkEntry(tab, bookmark);
  const views = useViews.getState();
  if (!entry) return views.toast(t('bookmarks.missing'), 'info');
  views.select(tab.id, { source: entry.source, index: entry.index });
  if (entry.position === null) return views.toast(t('bookmarks.hidden'), 'info');
  views.scrollToPosition(tab.id, entry.position);
}

/** Sélectionne la ligne affichée au rang `position` et la fait défiler dans la grille. */
export async function goToPosition(tab: ViewTab, position: number) {
  const [row] = await backend.getRows(tab.id, position, 1).catch(() => []);
  if (!row) return;
  const views = useViews.getState();
  views.select(tab.id, { source: row.source, index: row.index });
  views.scrollToPosition(tab.id, position);
}

/**
 * Signet suivant (1) ou précédent (-1) dans l'ordre de la grille, en boucle (F2 / Maj+F2) :
 * les signets posés et, si le réglage est actif, les erreurs de la vue (signets
 * automatiques). On va au plus proche des deux ; après le dernier, on reprend au début.
 */
export async function jumpToBookmark(tab: ViewTab, direction: 1 | -1) {
  const errors = useSettings.getState().errorBookmarks;
  if (tab.bookmarks.length === 0 && !errors) return;
  const ranks = await bookmarkPositions(tab);
  const current = tab.selected
    ? ((await backend.getEntry(tab.id, tab.selected.source, tab.selected.index).catch(() => null))
        ?.position ?? null)
    : null;
  const nextError = (from: number | null) =>
    errors ? backend.nextError(tab.id, from, direction === 1).catch(() => null) : null;
  const target =
    nearest(direction, nextRank(ranks, current, direction), await nextError(current)) ??
    (current === null
      ? null
      : nearest(direction, nextRank(ranks, null, direction), await nextError(null)));
  if (target === null) {
    return useViews
      .getState()
      .toast(t(tab.bookmarks.length > 0 ? 'bookmarks.allHidden' : 'bookmarks.noErrors'), 'info');
  }
  await goToPosition(tab, target);
}
