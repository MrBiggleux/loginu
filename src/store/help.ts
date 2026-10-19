import { create } from 'zustand';
import type { HelpTopicId } from '../help/types';

interface HelpState {
  open: boolean;
  /** Sujet affiché (gardé d'une ouverture à l'autre). */
  topic: HelpTopicId;
  /** Ouvre l'aide, sur un sujet donné ou sur le dernier consulté. */
  show: (topic?: HelpTopicId) => void;
  setTopic: (topic: HelpTopicId) => void;
  close: () => void;
}

/** Aide intégrée : ouverte depuis la barre de titre (F1), l'accueil ou un panneau. */
export const useHelp = create<HelpState>()((set) => ({
  open: false,
  topic: 'start',
  show: (topic) => set((s) => ({ open: true, topic: topic ?? s.topic })),
  setTopic: (topic) => set({ topic }),
  close: () => set({ open: false }),
}));
