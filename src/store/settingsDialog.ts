import { create } from 'zustand';

/** Sections de la fenêtre Réglages (voir `SettingsDialog`). */
export type SettingsTabId =
  'appearance' | 'rules' | 'formats' | 'columns' | 'network' | 'sql' | 'ai' | 'updates';

interface SettingsDialogState {
  open: boolean;
  /** Section affichée (gardée d'une ouverture à l'autre). */
  tab: SettingsTabId;
  /** Ouvre les réglages, sur une section donnée ou sur la dernière consultée. */
  show: (tab?: SettingsTabId) => void;
  setTab: (tab: SettingsTabId) => void;
  toggle: () => void;
  close: () => void;
}

/** Fenêtre Réglages : ouverte depuis la barre de titre, un raccourci ou un menu. */
export const useSettingsDialog = create<SettingsDialogState>()((set) => ({
  open: false,
  tab: 'appearance',
  show: (tab) => set((s) => ({ open: true, tab: tab ?? s.tab })),
  setTab: (tab) => set({ tab }),
  toggle: () => set((s) => ({ open: !s.open })),
  close: () => set({ open: false }),
}));
