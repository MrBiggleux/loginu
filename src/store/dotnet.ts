import { create } from 'zustand';

export type DotnetTab = 'launch' | 'env' | 'ef6';

interface DotnetState {
  open: boolean;
  tab: DotnetTab;
  show: (tab?: DotnetTab) => void;
  setTab: (tab: DotnetTab) => void;
  close: () => void;
}

/** Assistant « Application .NET » : ouvert depuis les sources, les flux reçus ou l'aide. */
export const useDotnet = create<DotnetState>()((set) => ({
  open: false,
  tab: 'launch',
  show: (tab) => set((s) => ({ open: true, tab: tab ?? s.tab })),
  setTab: (tab) => set({ tab }),
  close: () => set({ open: false }),
}));
