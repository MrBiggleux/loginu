import { Minimize2 } from 'lucide-react';
import { useEffect } from 'react';
import { useT } from '../i18n';
import { shortcutLabel } from '../lib/shortcuts';
import { useAiEnabled } from '../store/assist';
import { useDrag } from '../store/drag';
import { useLayout } from '../store/layout';
import { useSettings } from '../store/settings';
import type { ViewTab } from '../store/views';
import { ActivityBar } from './dock/ActivityBar';
import { DockGuides, DockZone } from './dock/Dock';
import { EmptyState } from './EmptyState';
import { FilterBar } from './FilterBar';
import { LogTable } from './LogTable';
import { StatusBar } from './StatusBar';
import { TimelineStrip } from './TimelineStrip';
import { Toolbar } from './Toolbar';

/**
 * Rappel affiché à l'entrée du mode focus, puis estompé : comment en sortir. Un clic en
 * sort aussi.
 */
function FocusHint() {
  const setFocus = useLayout((s) => s.setFocus);
  const t = useT();
  return (
    <button className="focus-hint" onClick={() => setFocus(false)}>
      <Minimize2 size={14} />
      {t('focus.hint', { shortcut: shortcutLabel('focus', t) })}
    </button>
  );
}

/**
 * Contenu d'un onglet, façon IDE : barre d'activité, zones d'ancrage à gauche, à droite,
 * sous la liste des évènements (largeur partagée avec elle) et en bas de la fenêtre (toute
 * la largeur, sous les zones latérales), et la liste des évènements au centre.
 */
export function Workspace({ tab }: { tab: ViewTab }) {
  const dragging = useDrag((s) => s.data !== null);
  const focus = useLayout((s) => s.focus);
  const ai = useAiEnabled();
  // Fonctions IA désactivées : le panneau des analyses se ferme (il se rouvre à sa place).
  useEffect(() => {
    if (!ai) useLayout.getState().hide('analysis');
  }, [ai]);
  const empty = tab.sources.length === 0;
  const showTimeline = useSettings((s) => s.showTimeline);

  // Onglet tout neuf (ni fichier ni dossier suivi) : l'accueil en plein écran, comme au
  // démarrage, sans les panneaux qui n'auraient rien à montrer.
  if (empty && tab.folders.length === 0) return <EmptyState intoTab />;

  // Mode focus : la liste des évènements seule, sur toute la fenêtre.
  if (focus && !empty) {
    return (
      <div className="workspace focus">
        <main className="center">
          <Toolbar tab={tab} />
          <FilterBar tab={tab} />
          {showTimeline && <TimelineStrip tab={tab} />}
          <LogTable tab={tab} />
        </main>
        <FocusHint />
      </div>
    );
  }

  return (
    <>
      <div className={`workspace${dragging ? ' dragging' : ''}`}>
        <ActivityBar />
        <div className="workspace-main">
          <div className="workspace-row">
            <DockZone zone="left" tab={tab} />
            <main className="center">
              {empty ? (
                <EmptyState intoTab />
              ) : (
                <>
                  <Toolbar tab={tab} />
                  <FilterBar tab={tab} />
                  {showTimeline && <TimelineStrip tab={tab} />}
                  <LogTable tab={tab} />
                </>
              )}
              <DockZone zone="bottom" tab={tab} />
            </main>
            <DockZone zone="right" tab={tab} />
          </div>
          <DockZone zone="footer" tab={tab} />
          <DockGuides />
        </div>
      </div>
      <StatusBar tab={tab} />
    </>
  );
}
