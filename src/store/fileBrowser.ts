import { create } from 'zustand';

/** Ce que l'on choisit : des fichiers, un dossier à suivre, un espace de travail, ou un
 * emplacement d'enregistrement. */
export type BrowseMode = 'files' | 'folder' | 'workspace' | 'save';

interface Request {
  mode: BrowseMode;
  /** Nom proposé (mode `save`). */
  defaultName?: string;
  resolve: (paths: string[]) => void;
}

interface FileBrowserState {
  request: Request | null;
}

/**
 * Navigateur de fichiers du serveur Loginu, à la place des dialogues natifs : une demande à
 * la fois, résolue par la fenêtre `ServerFileBrowser` (liste vide : annulé).
 */
export const useFileBrowser = create<FileBrowserState>()(() => ({ request: null }));

export function browse(mode: BrowseMode, defaultName?: string): Promise<string[]> {
  useFileBrowser.getState().request?.resolve([]);
  return new Promise((resolve) => {
    useFileBrowser.setState({
      request: {
        mode,
        defaultName,
        resolve: (paths) => {
          useFileBrowser.setState({ request: null });
          resolve(paths);
        },
      },
    });
  });
}
