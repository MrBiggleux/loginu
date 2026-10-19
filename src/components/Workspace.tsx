import { useLayout } from '../store/layout';
import { useSettings } from '../store/settings';
import type { ViewTab } from '../store/views';
import { ActivityBar } from './dock/ActivityBar';
import { DockArea } from './dock/DockArea';
import { DropOverlay } from './dock/DropOverlay';
import { EmptyState } from './EmptyState';
import { FilterBar } from './FilterBar';
import { LogTable } from './LogTable';
import { StatusBar } from './StatusBar';
import { TimelineStrip } from './TimelineStrip';
import { Toolbar } from './Toolbar';

/**
 * Contenu d'un onglet, façon IDE : barre d'activité, zones d'ancrage à gauche, à droite
 * et en bas (panneaux déplaçables), et la liste des évènements au centre.
 */
export function Workspace({ tab }: { tab: ViewTab }) {
  const dragging = useLayout((s) => s.drag !== null);
  const empty = tab.sources.length === 0;
  const showTimeline = useSettings((s) => s.showTimeline);

  // Onglet tout neuf (ni fichier ni dossier suivi) : l'accueil en plein écran, comme au
  // démarrage, sans les panneaux qui n'auraient rien à montrer.
  if (empty && tab.folders.length === 0) return <EmptyState intoTab />;

  return (
    <>
      <div className={`workspace${dragging ? ' dragging' : ''}`}>
        <ActivityBar />
        <DockArea side="left" tab={tab} />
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
          <DockArea side="bottom" tab={tab} />
        </main>
        <DockArea side="right" tab={tab} />
        {dragging && <DropOverlay />}
      </div>
      <StatusBar tab={tab} />
    </>
  );
}
