import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type RecentKind = 'file' | 'folder' | 'workspace';

export interface RecentItem {
  kind: RecentKind;
  path: string;
  /** Dernière ouverture (ms). */
  at: number;
}

const MAX_RECENT = 12;

interface RecentState {
  items: RecentItem[];
  add: (kind: RecentKind, paths: string[]) => void;
  remove: (path: string) => void;
  clear: () => void;
}

/** Fichiers, dossiers et espaces de travail ouverts récemment (écran d'accueil). */
export const useRecent = create<RecentState>()(
  persist(
    (set) => ({
      items: [],
      add: (kind, paths) =>
        set((s) => {
          const added = paths.map((path) => ({ kind, path, at: Date.now() }));
          const kept = s.items.filter((item) => !added.some((a) => a.path === item.path));
          return { items: [...added, ...kept].slice(0, MAX_RECENT) };
        }),
      remove: (path) => set((s) => ({ items: s.items.filter((item) => item.path !== path) })),
      clear: () => set({ items: [] }),
    }),
    { name: 'loggy-recent', partialize: (s) => ({ items: s.items }) },
  ),
);
