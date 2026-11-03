import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type RecentKind = 'file' | 'folder' | 'url' | 'workspace';

export interface RecentItem {
  kind: RecentKind;
  path: string;
  /** Dernière ouverture (ms). */
  at: number;
  /** Favori : a sa section dans l'accueil, jamais retiré automatiquement. */
  pinned?: boolean;
}

/** Nombre d'éléments récents gardés, favoris non compris. */
export const MAX_RECENT = 12;

/**
 * Ajoute des chemins en tête de la liste (un chemin déjà présent remonte et garde son état
 * de favori), puis ne garde que les `MAX_RECENT` derniers éléments non favoris.
 */
export function addRecent(
  items: RecentItem[],
  kind: RecentKind,
  paths: string[],
  now = Date.now(),
): RecentItem[] {
  const added = paths.map((path) => ({
    kind,
    path,
    at: now,
    ...(items.some((i) => i.path === path && i.pinned) ? { pinned: true } : {}),
  }));
  const all = [...added, ...items.filter((item) => !paths.includes(item.path))];
  let others = 0;
  return all.filter((item) => item.pinned || ++others <= MAX_RECENT);
}

export const togglePinned = (items: RecentItem[], path: string): RecentItem[] =>
  items.map((item) => {
    if (item.path !== path) return item;
    const { pinned: _pinned, ...rest } = item;
    return item.pinned ? rest : { ...item, pinned: true };
  });

interface RecentState {
  items: RecentItem[];
  add: (kind: RecentKind, paths: string[]) => void;
  remove: (path: string) => void;
  togglePin: (path: string) => void;
  /** Efface les éléments récents (de ce type, ou tous), sauf les favoris. */
  clear: (kind?: (kind: RecentKind) => boolean) => void;
}

/** Fichiers, dossiers, URL et espaces de travail ouverts récemment, et favoris (écran d'accueil). */
export const useRecent = create<RecentState>()(
  persist(
    (set) => ({
      items: [],
      add: (kind, paths) => set((s) => ({ items: addRecent(s.items, kind, paths) })),
      remove: (path) => set((s) => ({ items: s.items.filter((item) => item.path !== path) })),
      togglePin: (path) => set((s) => ({ items: togglePinned(s.items, path) })),
      clear: (kind = () => true) =>
        set((s) => ({ items: s.items.filter((item) => item.pinned || !kind(item.kind)) })),
    }),
    { name: 'loggy-recent', partialize: (s) => ({ items: s.items }) },
  ),
);
