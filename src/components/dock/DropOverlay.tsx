import { createPortal } from 'react-dom';
import { useT, type MessageKey } from '../../i18n';
import { DOCK_SIDES, useLayout, type DockSide } from '../../store/layout';
import { PANELS } from './panels';

const LABELS: Record<DockSide, MessageKey> = {
  left: 'dock.dockLeft',
  right: 'dock.dockRight',
  bottom: 'dock.dockBottom',
};

/** Zones de dépôt affichées pendant le déplacement d'un panneau, et son « fantôme ». */
export function DropOverlay() {
  const drag = useLayout((s) => s.drag);
  const t = useT();
  if (!drag) return null;
  const { titleKey, icon: Icon } = PANELS[drag.panel];

  const setOver = (over: DockSide | null) =>
    useLayout.setState((s) => (s.drag ? { drag: { ...s.drag, over } } : {}));

  return (
    <>
      <div className="drop-overlay">
        {DOCK_SIDES.map((side) => (
          <div
            key={side}
            className={`drop-zone-${side}${drag.over === side ? ' over' : ''}`}
            onPointerEnter={() => setOver(side)}
            onPointerLeave={() => setOver(null)}
          >
            <span>{t(LABELS[side])}</span>
          </div>
        ))}
      </div>
      {createPortal(
        <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 12 }}>
          <Icon size={13} /> {t(titleKey)}
        </div>,
        document.body,
      )}
    </>
  );
}
