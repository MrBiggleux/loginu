import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, Ellipsis, X } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { useLayout, type DockSide, type PanelId } from '../../store/layout';
import type { ViewTab } from '../../store/views';
import { Popover } from '../Popover';
import { PANELS } from './panels';

/** Distance (px) à parcourir avant qu'un clic sur un onglet devienne un glisser. */
const DRAG_THRESHOLD = 5;

/** Une zone d'ancrage (gauche, droite ou bas) : onglets de ses panneaux et panneau actif. */
export function DockArea({ side, tab }: { side: DockSide; tab: ViewTab }) {
  const area = useLayout((s) => s.areas[side]);
  const setOpen = useLayout((s) => s.setOpen);
  const t = useT();
  if (!area.open || !area.active || area.panels.length === 0) return null;

  const Panel = PANELS[area.active].component;
  const style: CSSProperties = side === 'bottom' ? { height: area.size } : { width: area.size };

  return (
    <section className={`dock dock-${side}`} style={style}>
      <Resizer side={side} />
      <header className="dock-head">
        <div className="dock-tabs">
          {area.panels.map((id) => (
            <DockTab key={id} id={id} side={side} active={id === area.active} />
          ))}
        </div>
        <PanelMenu panel={area.active} side={side} />
        <button
          className="icon-btn small"
          title={t('dock.hideArea')}
          onClick={() => setOpen(side, false)}
        >
          <X size={14} />
        </button>
      </header>
      <div className="dock-body">
        <Panel tab={tab} />
      </div>
    </section>
  );
}

/**
 * Onglet de panneau. Un clic l'active ; un glisser le déplace vers une autre zone.
 * Le glisser utilise les évènements pointeur plutôt que le drag & drop HTML5, perturbé
 * dans Tauri sous Windows quand le dépôt de fichiers est activé.
 */
function DockTab({ id, side, active }: { id: PanelId; side: DockSide; active: boolean }) {
  const { titleKey, icon: Icon } = PANELS[id];
  const t = useT();

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;

    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD)
        return;
      dragging = true;
      useLayout.setState((s) => ({
        drag: { panel: id, x: ev.clientX, y: ev.clientY, over: s.drag?.over ?? null },
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const { drag, move: movePanel, setActive, setDrag } = useLayout.getState();
      if (dragging && drag?.over) movePanel(id, drag.over);
      else if (!dragging) setActive(side, id);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <button
      className={`dock-tab${active ? ' active' : ''}`}
      onPointerDown={onPointerDown}
      title={t('dock.dragHint')}
    >
      <Icon size={13} />
      {t(titleKey)}
    </button>
  );
}

const MOVES: { side: DockSide; label: MessageKey; icon: typeof ArrowLeftToLine }[] = [
  { side: 'left', label: 'dock.dockLeft', icon: ArrowLeftToLine },
  { side: 'right', label: 'dock.dockRight', icon: ArrowRightToLine },
  { side: 'bottom', label: 'dock.dockBottom', icon: ArrowDownToLine },
];

/** Alternative au glisser-déposer : déplacer le panneau par un menu. */
function PanelMenu({ panel, side }: { panel: PanelId; side: DockSide }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const move = useLayout((s) => s.move);
  const t = useT();
  return (
    <>
      <button
        className="icon-btn small"
        title={t('dock.move')}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <Ellipsis size={14} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={200}>
          <h4>{t(PANELS[panel].titleKey)}</h4>
          <div className="menu">
            {MOVES.filter((m) => m.side !== side).map(({ side: target, label, icon: Icon }) => (
              <button
                key={target}
                className="btn ghost small"
                onClick={() => {
                  move(panel, target);
                  setAnchor(null);
                }}
              >
                <Icon size={13} /> {t(label)}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

/** Poignée de redimensionnement, sur le bord intérieur de la zone. */
function Resizer({ side }: { side: DockSide }) {
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const start = side === 'bottom' ? e.clientY : e.clientX;
    const startSize = useLayout.getState().areas[side].size;
    const handle = e.currentTarget;
    handle.classList.add('dragging');
    document.body.classList.add(side === 'bottom' ? 'resizing-row' : 'resizing-col');

    const move = (ev: PointerEvent) => {
      const delta = (side === 'bottom' ? ev.clientY : ev.clientX) - start;
      useLayout.getState().resize(side, side === 'left' ? startSize + delta : startSize - delta);
    };
    const up = () => {
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing-row', 'resizing-col');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return <div className={`dock-resizer dock-resizer-${side}`} onPointerDown={onPointerDown} />;
}
