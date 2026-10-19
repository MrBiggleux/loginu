import { useEffect, useState } from 'react';
import { backend } from './lib/backend';
import { matches } from './lib/shortcuts';
import { useTheme } from './hooks/useTheme';
import { useSettings } from './store/settings';
import { openFiles } from './store/actions';
import { useActiveTab, useViews } from './store/views';
import { isWorkspacePath, openWorkspace, saveWorkspace, startSession } from './store/workspace';
import { TitleBar } from './components/TitleBar';
import { EmptyState } from './components/EmptyState';
import { Workspace } from './components/Workspace';
import { SettingsDrawer } from './components/settings/SettingsDrawer';
import { Toasts } from './components/Toasts';
import { BusyIndicator } from './components/BusyIndicator';
import { TooltipLayer } from './components/TooltipLayer';
import { ServerFileBrowser } from './components/ServerFileBrowser';

export function App() {
  const theme = useTheme();
  const tab = useActiveTab();
  const animate = useSettings((s) => s.animateNewLines);
  const pollInterval = useSettings((s) => s.pollInterval);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Abonnements au moteur : mises à jour des fichiers et glisser-déposer.
  useEffect(() => {
    const unsubscribe = [
      backend.onUpdate((event) => useViews.getState().handleUpdate(event)),
      backend.onFileDrop((paths) => {
        // Un espace de travail déposé remplace les onglets.
        const workspace = paths.find(isWorkspacePath);
        if (workspace) return void openWorkspace(workspace);
        const { activeId, openPaths } = useViews.getState();
        // Maj enfoncée pendant le dépôt : ajout à la vue courante (voir EmptyState).
        void openPaths(paths, dropIntoActive ? (activeId ?? undefined) : undefined);
      }),
    ];
    return () => unsubscribe.forEach((p) => p.then((off) => off()));
  }, []);

  // Onglets de la session précédente.
  useEffect(() => void startSession(), []);

  useEffect(() => {
    void backend.setPollInterval(pollInterval);
  }, [pollInterval]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      dropIntoActive = e.shiftKey;
      if (matches(e, 'open') || matches(e, 'openInTab')) {
        e.preventDefault();
        void openFiles(e.shiftKey);
      } else if (matches(e, 'newTab')) {
        e.preventDefault();
        void useViews.getState().newTab();
      } else if (matches(e, 'saveWorkspace') || matches(e, 'saveWorkspaceAs')) {
        e.preventDefault();
        void saveWorkspace(e.shiftKey);
      } else if (matches(e, 'settings')) {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => (dropIntoActive = e.shiftKey);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  return (
    <div className={`app${animate ? '' : ' reduce-motion'}`}>
      <BusyIndicator />
      <TooltipLayer />
      <TitleBar isDark={theme === 'dark'} onOpenSettings={() => setSettingsOpen(true)} />
      {tab ? <Workspace key={tab.id} tab={tab} /> : <EmptyState />}
      {settingsOpen && <SettingsDrawer onClose={() => setSettingsOpen(false)} />}
      <Toasts />
      {backend.kind === 'server' && <ServerFileBrowser />}
    </div>
  );
}

let dropIntoActive = false;
