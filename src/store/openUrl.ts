import { create } from 'zustand';

interface OpenUrlState {
  open: boolean;
  /** Vue où ajouter le document (sinon : nouvel onglet). */
  into?: number;
  show: (into?: number) => void;
  close: () => void;
}

/** Fenêtre « Ouvrir une URL » : barre de titre, accueil, panneau Sources ou raccourci. */
export const useOpenUrl = create<OpenUrlState>()((set) => ({
  open: false,
  show: (into) => set({ open: true, into }),
  close: () => set({ open: false, into: undefined }),
}));
