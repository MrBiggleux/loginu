import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT, type MessageKey } from '../../i18n';
import {
  DOCK_SIDES,
  isHorizontal,
  useLayout,
  type DockSide,
  type DropTarget,
} from '../../store/layout';
import { PANELS } from './panels';

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Cible de dépôt : zone sensible, aperçu de la place prise, libellé. */
interface Zone {
  target: DropTarget;
  hit: Rect;
  preview: Rect;
  label: MessageKey;
  /** Zone d'ancrage masquée : affichée en pointillés pendant tout le glisser. */
  area: boolean;
}

const AREA_LABELS: Record<DockSide, MessageKey> = {
  left: 'dock.dockLeft',
  right: 'dock.dockRight',
  bottom: 'dock.dockBottom',
  footer: 'dock.dockFooter',
};

/** Part d'un groupe (depuis chaque bord) qui dépose le panneau à côté plutôt qu'en onglet. */
const EDGE = 0.3;

/**
 * Cibles de dépôt affichées pendant le déplacement d'un panneau, et son « fantôme ».
 * Sur chaque groupe affiché : ses bords superposent le panneau (au-dessus, en dessous, ou
 * à gauche, à droite dans la zone du bas), son centre l'ajoute en onglet. Une zone masquée
 * le reçoit en entier. Les positions sont mesurées au début du glisser : la disposition ne
 * change pas pendant ce temps.
 */
export function DropOverlay() {
  const drag = useLayout((s) => s.drag);
  const ref = useRef<HTMLDivElement>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const t = useT();
  const panel = drag?.panel;

  useLayoutEffect(() => {
    const overlay = ref.current;
    if (!overlay || !panel) return;
    setZones(measure(overlay, panel));
  }, [panel]);

  if (!drag) return null;
  const { titleKey, icon: Icon } = PANELS[drag.panel];

  const enter = (index: number) => {
    setHover(index);
    useLayout.setState((s) => (s.drag ? { drag: { ...s.drag, over: zones[index].target } } : {}));
  };
  const leave = (index: number) => {
    setHover((h) => (h === index ? null : h));
    useLayout.setState((s) =>
      s.drag && s.drag.over === zones[index].target ? { drag: { ...s.drag, over: null } } : {},
    );
  };
  const active = hover !== null ? zones[hover] : null;

  return (
    <>
      <div className="drop-overlay" ref={ref}>
        {zones.map((zone, i) =>
          zone.area ? <div key={`a${i}`} className="drop-area" style={zone.preview} /> : null,
        )}
        {active && (
          <div className="drop-preview" style={active.preview}>
            <span>{t(active.label)}</span>
          </div>
        )}
        {zones.map((zone, i) => (
          <div
            key={i}
            className="drop-hit"
            style={zone.hit}
            onPointerEnter={() => enter(i)}
            onPointerLeave={() => leave(i)}
          />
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

/** Calcule les cibles à partir des éléments affichés, relativement à la superposition. */
function measure(overlay: HTMLElement, panel: string): Zone[] {
  const origin = overlay.getBoundingClientRect();
  const local = (r: DOMRect): Rect => ({
    left: r.left - origin.left,
    top: r.top - origin.top,
    width: r.width,
    height: r.height,
  });
  const { areas } = useLayout.getState();
  const workspace = overlay.parentElement!;
  const zones: Zone[] = [];

  for (const side of DOCK_SIDES) {
    const elements = workspace.querySelectorAll<HTMLElement>(`.dock-group[data-side="${side}"]`);
    for (const element of elements) {
      const index = Number(element.dataset.group);
      const group = areas[side].groups[index];
      if (!group || (group.panels.length === 1 && group.panels[0] === panel)) continue;
      zones.push(...groupZones(local(element.getBoundingClientRect()), side, index, group.panels));
    }
  }

  // Zones masquées : à gauche, à droite et sous la liste des évènements ; en bas de la
  // fenêtre, une bande sur toute la largeur, sous les autres.
  const center = workspace.querySelector<HTMLElement>('.center');
  const main = workspace.querySelector<HTMLElement>('.workspace-main');
  if (center && main) {
    const c = local(center.getBoundingClientRect());
    const m = local(main.getBoundingClientRect());
    const bottomDock = center.querySelector<HTMLElement>('.dock-bottom');
    const footerShown = !!workspace.querySelector('.dock-footer');
    const available = bottomDock ? local(bottomDock.getBoundingClientRect()).top - c.top : c.height;
    // Sans zone en bas de la fenêtre, sa bande prend le bas de la liste des évènements.
    const height = footerShown ? available : Math.min(available, c.height * 0.84);
    const sideWidth = c.width * 0.26;
    const hidden: Record<DockSide, Rect> = {
      left: { left: c.left + 8, top: c.top + 8, width: sideWidth, height: height - 16 },
      right: {
        left: c.left + c.width - sideWidth - 8,
        top: c.top + 8,
        width: sideWidth,
        height: height - 16,
      },
      bottom: {
        left: c.left + sideWidth + 16,
        top: c.top + height * 0.62 - 8,
        width: c.width - 2 * sideWidth - 32,
        height: height * 0.38,
      },
      footer: {
        left: m.left + 8,
        top: m.top + m.height * 0.86,
        width: m.width - 16,
        height: m.height * 0.14 - 8,
      },
    };
    for (const side of DOCK_SIDES) {
      if (workspace.querySelector(`.dock-${side}`)) continue;
      const rect = hidden[side];
      zones.push({
        target: { side, place: 'area' },
        hit: rect,
        preview: rect,
        label: AREA_LABELS[side],
        area: true,
      });
    }
  }
  return zones;
}

/** Trois cibles par groupe : bord de début, centre (onglet), bord de fin. */
function groupZones(r: Rect, side: DockSide, group: number, panels: string[]): Zone[] {
  const vertical = !isHorizontal(side);
  const length = vertical ? r.height : r.width;
  const edge = length * EDGE;
  const half = length / 2;
  const slice = (offset: number, size: number): Rect =>
    vertical
      ? { left: r.left, top: r.top + offset, width: r.width, height: size }
      : { left: r.left + offset, top: r.top, width: size, height: r.height };

  const zones: Zone[] = [
    {
      target: { side, place: 'before', group },
      hit: slice(0, edge),
      preview: slice(0, half),
      label: vertical ? 'dock.dropAbove' : 'dock.dropLeft',
      area: false,
    },
    {
      target: { side, place: 'after', group },
      hit: slice(length - edge, edge),
      preview: slice(half, half),
      label: vertical ? 'dock.dropBelow' : 'dock.dropRight',
      area: false,
    },
  ];
  // Un onglet de ce groupe y est déjà : pas de cible « onglet ».
  if (!panels.includes(useLayout.getState().drag?.panel ?? '')) {
    zones.push({
      target: { side, place: 'tab', group },
      hit: slice(edge, length - 2 * edge),
      preview: r,
      label: 'dock.dropTab',
      area: false,
    });
  }
  return zones;
}
