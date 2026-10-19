import { backend } from '../lib/backend';
import { t } from '../i18n';
import { columnLabel } from '../lib/labels';
import { spanCount, toSpans } from '../lib/groupLayout';
import { TEXT_COLUMN, type ExportFormat } from '../lib/types';
import { isColumnVisible, useSettings } from './settings';
import { useLayout } from './layout';
import { tabTitle, useViews, type Selection, type ViewTab } from './views';

/** Groupe du filtre « Suivre cet identifiant » (un seul à la fois). */
export const CORRELATION_GROUP = 'correlation';

/** Groupe des filtres de niveau (puces de la barre d'outils, panneau Statistiques). */
export const LEVELS_GROUP = 'levels';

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
  useLayout.getState().reveal('trace');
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
  const columns = tab.columns.filter((c) => isColumnVisible(settings, c.name, c.kind));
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
