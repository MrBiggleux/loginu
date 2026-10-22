import { create } from 'zustand';

/** Onglets du panneau Réglages (voir `SettingsDrawer`). */
export type SettingsTabId = 'appearance' | 'rules' | 'formats' | 'columns' | 'network' | 'sql';

interface SettingsDrawerState {
  open: boolean;
  /** Onglet affiché (gardé d'une ouverture à l'autre). */
  tab: SettingsTabId;
  /** Ouvre les réglages, sur un onglet donné ou sur le dernier consulté. */
  show: (tab?: SettingsTabId) => void;
  setTab: (tab: SettingsTabId) => void;
  toggle: () => void;
  close: () => void;
}

/** Panneau Réglages : ouvert depuis la barre de titre, un raccourci ou un menu. */
export const useSettingsDrawer = create<SettingsDrawerState>()((set) => ({
  open: false,
  tab: 'appearance',
  show: (tab) => set((s) => ({ open: true, tab: tab ?? s.tab })),
  setTab: (tab) => set({ tab }),
  toggle: () => set((s) => ({ open: !s.open })),
  close: () => set({ open: false }),
}));
