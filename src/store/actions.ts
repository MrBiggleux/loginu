import { backend } from '../lib/backend';
import { useViews, type ViewTab } from './views';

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
