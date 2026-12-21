import { useEffect } from 'react';
import { backend } from './lib/backend';
import { isModKey, matches } from './lib/shortcuts';
import { useTheme } from './hooks/useTheme';
import { useSettings } from './store/settings';
import { jumpToBookmark, openFiles, addSelectedBookmark } from './store/actions';
import { useActiveTab, useViews } from './store/views';
import { isWorkspacePath, openWorkspace, saveWorkspace, startSession } from './store/workspace';
import { TitleBar } from './components/TitleBar';
import { EmptyState } from './components/EmptyState';
import { Workspace } from './components/Workspace';
import { SettingsDialog } from './components/settings/SettingsDialog';
import { Toasts } from './components/Toasts';
import { TooltipLayer } from './components/TooltipLayer';
import { ServerFileBrowser } from './components/ServerFileBrowser';
import { HelpDialog } from './components/help/HelpDialog';
import { TourDialog } from './components/help/TourDialog';
import { SqlRunDialog } from './components/sql/SqlRunDialog';
import { useSql } from './store/sql';
import { DotnetDialog } from './components/dotnet/DotnetDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useHelp } from './store/help';
import { useDotnet } from './store/dotnet';
import { useLayout } from './store/layout';
import { watchCompanions } from './store/notifications';
import { useOnboarding } from './store/onboarding';
import { useSettingsDialog } from './store/settingsDialog';
import { closeUpdateDialog, useUpdates } from './store/updates';
import { startUpdateChecks } from './lib/updateActions';
import { UpdateDialog } from './components/updates/UpdateDialog';
import { useOpenUrl } from './store/openUrl';
import { OpenUrlDialog } from './components/OpenUrlDialog';

export function App() {
  const theme = useTheme();
  const tab = useActiveTab();
  const animate = useSettings((s) => s.animateNewLines);
  const pollInterval = useSettings((s) => s.pollInterval);
  const settingsOpen = useSettingsDialog((s) => s.open);
  const updateOpen = useUpdates((s) => s.dialogOpen);
  const helpOpen = useHelp((s) => s.open);
  const tourOpen = useOnboarding((s) => s.tourOpen);
  const sqlOpen = useSql((s) => s.draft !== null);
  const dotnetOpen = useDotnet((s) => s.open);
  const openUrlOpen = useOpenUrl((s) => s.open);
  // Mode focus : seulement pour un onglet qui affiche des évènements.
  const canFocus = !!tab && tab.sources.length > 0;
  const focus = useLayout((s) => s.focus) && canFocus;

  useEffect(() => {
    if (!canFocus) useLayout.getState().setFocus(false);
  }, [canFocus]);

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

  // Onglets de la session précédente, puis la prise en main (installation) ou les
  // nouveautés (mise à jour), une fois par version.
  useEffect(() => {
    void startSession().finally(() => useOnboarding.getState().greet());
    watchCompanions();
  }, []);

  // Mises à jour automatiques (application de bureau) : recherche au lancement puis toutes
  // les six heures. Astuce React : la fonction renvoyée par l'effet arrête les minuteries au
  // démontage (et au double montage du mode strict, en développement).
  useEffect(() => {
    const stop = startUpdateChecks();
    return stop;
  }, []);

  useEffect(() => {
    void backend.setPollInterval(pollInterval);
  }, [pollInterval]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      dropIntoActive = e.shiftKey;
      if (matches(e, 'open') || matches(e, 'openInTab')) {
        e.preventDefault();
        void openFiles(e.shiftKey);
      } else if (
        (matches(e, 'openUrl') || matches(e, 'openUrlInTab')) &&
        backend.kind !== 'server'
      ) {
        e.preventDefault();
        const { activeId } = useViews.getState();
        useOpenUrl.getState().show(e.shiftKey ? (activeId ?? undefined) : undefined);
      } else if (matches(e, 'newTab')) {
        e.preventDefault();
        void useViews.getState().newTab();
      } else if (matches(e, 'saveWorkspace') || matches(e, 'saveWorkspaceAs')) {
        e.preventDefault();
        void saveWorkspace(e.shiftKey);
      } else if (matches(e, 'settings')) {
        e.preventDefault();
        useSettingsDialog.getState().toggle();
      } else if (matches(e, 'focus')) {
        e.preventDefault();
        const layout = useLayout.getState();
        layout.setFocus(!layout.focus);
      } else if (e.key === 'Escape' && leavesFocus(e)) {
        e.preventDefault();
        useLayout.getState().setFocus(false);
      } else if (e.key === 'F2') {
        // Signets : {mod}+F2 en pose un, F2 / Maj+F2 suivant ou précédent.
        const { tabs, activeId } = useViews.getState();
        const tab = tabs.find((x) => x.id === activeId);
        if (!tab) return;
        e.preventDefault();
        if (isModKey(e)) void addSelectedBookmark(tab);
        else void jumpToBookmark(tab, e.shiftKey ? -1 : 1);
      } else if (e.key === 'F1') {
        e.preventDefault();
        const help = useHelp.getState();
        if (help.open) help.close();
        else help.show();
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
    <div className={`app${animate ? '' : ' reduce-motion'}${focus ? ' focus-mode' : ''}`}>
      <TooltipLayer />
      {!focus && (
        <TitleBar
          isDark={theme === 'dark'}
          onOpenSettings={() => useSettingsDialog.getState().show()}
        />
      )}
      {tab ? (
        <ErrorBoundary key={tab.id} what="view">
          <Workspace tab={tab} />
        </ErrorBoundary>
      ) : (
        <EmptyState />
      )}
      {settingsOpen && <SettingsDialog onClose={closeSettings} />}
      {updateOpen && (
        <ErrorBoundary what="help" onDismiss={closeUpdateDialog}>
          <UpdateDialog />
        </ErrorBoundary>
      )}
      {helpOpen && (
        <ErrorBoundary what="help" onDismiss={closeBrokenHelp}>
          <HelpDialog />
        </ErrorBoundary>
      )}
      {sqlOpen && (
        <ErrorBoundary what="help" onDismiss={() => useSql.getState().close()}>
          <SqlRunDialog />
        </ErrorBoundary>
      )}
      {tourOpen && (
        <ErrorBoundary what="help" onDismiss={() => useOnboarding.getState().closeTour()}>
          <TourDialog />
        </ErrorBoundary>
      )}
      {dotnetOpen && (
        <ErrorBoundary what="help" onDismiss={() => useDotnet.getState().close()}>
          <DotnetDialog />
        </ErrorBoundary>
      )}
      {openUrlOpen && <OpenUrlDialog />}
      <Toasts />
      {backend.kind === 'server' && <ServerFileBrowser />}
    </div>
  );
}

let dropIntoActive = false;

const closeSettings = () => useSettingsDialog.getState().close();

/** Aide en erreur : fermée, et rouverte ensuite sur l'accueil plutôt que sur le même sujet. */
function closeBrokenHelp() {
  const help = useHelp.getState();
  help.setTopic('start');
  help.close();
}

/**
 * Échap quitte le mode focus, sauf s'il sert déjà ailleurs : champ de saisie, menu, boîte
 * de dialogue, ouverture à annuler, sélection de lignes à effacer (`preventDefault`).
 */
function leavesFocus(e: KeyboardEvent) {
  if (!useLayout.getState().focus || e.defaultPrevented || useViews.getState().busy) return false;
  const target = e.target as HTMLElement | null;
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return false;
  return !document.querySelector('.popover, [role="dialog"]');
}
