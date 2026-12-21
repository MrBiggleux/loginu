import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { UpdatePhase } from '../lib/updates';
import type { AppUpdateInfo, AppUpdateProgress, AppUpdateStatus } from '../lib/types';

/**
 * Mise à jour en cours (`lib/updateActions.ts`) : étape, release trouvée, avancement du
 * téléchargement, dernière erreur, fenêtre ouverte. Seule la version ignorée par
 * l'utilisateur est gardée entre deux lancements (stockage local).
 */
interface UpdatesState {
  /** Ce que le moteur permet sur ce poste ; `null` tant qu'il n'a pas répondu. */
  status: AppUpdateStatus | null;
  phase: UpdatePhase;
  info: AppUpdateInfo | null;
  progress: AppUpdateProgress | null;
  /** Échec de la dernière action demandée (erreur du moteur, traduite à l'affichage). */
  error: unknown;
  /** Dernière vérification (ms), réussie ou non. */
  checkedAt: number | null;
  /** Version que l'utilisateur ne veut plus voir annoncée. */
  skipped: string | null;
  /** Fenêtre de la mise à jour ouverte. */
  dialogOpen: boolean;
  set: (patch: Partial<Omit<UpdatesState, 'set'>>) => void;
}

export const useUpdates = create<UpdatesState>()(
  persist(
    (set) => ({
      status: null,
      phase: 'idle',
      info: null,
      progress: null,
      error: null,
      checkedAt: null,
      skipped: null,
      dialogOpen: false,
      set: (patch) => set(patch),
    }),
    {
      name: 'loginu-updates',
      version: 1,
      partialize: (s) => ({ skipped: s.skipped }),
    },
  ),
);

export const showUpdateDialog = () => useUpdates.getState().set({ dialogOpen: true });
export const closeUpdateDialog = () => useUpdates.getState().set({ dialogOpen: false });
