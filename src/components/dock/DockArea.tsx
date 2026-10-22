import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Columns2,
  Ellipsis,
  PanelBottom,
  Rows2,
  X,
} from 'lucide-react';
import { Fragment, useState, type CSSProperties } from 'react';
import { useT, type MessageKey } from '../../i18n';
import {
  groupShares,
  isAreaOpen,
  isHorizontal,
  useLayout,
  type DockGroup,
  type DockSide,
  type PanelId,
} from '../../store/layout';
import type { ViewTab } from '../../store/views';
import { Popover } from '../Popover';
import { PANELS } from './panels';

/** Distance (px) à parcourir avant qu'un clic sur un onglet devienne un glisser. */
const DRAG_THRESHOLD = 5;

/**
 * Une zone d'ancrage (gauche, droite, sous la grille ou bas de la fenêtre) : ses groupes de
 * panneaux ouverts, superposés (zones latérales) ou côte à côte (zones du bas), séparés par
 * des poignées.
 */
export function DockArea({ side, tab }: { side: DockSide; tab: ViewTab }) {
  const area = useLayout((s) => s.areas[side]);
  if (!isAreaOpen(area)) return null;

  const style: CSSProperties = isHorizontal(side) ? { height: area.size } : { width: area.size };
  const open = area.groups.map((g, index) => ({ g, index })).filter(({ g }) => g.open);
  // Astuce CSS : des `flex-grow` dont la somme est inférieure à 1 ne distribuent qu'une
  // partie de la place libre (un groupe seul de poids 0,5 n'occuperait que la moitié de la
  // zone) ; les parts, normalisées, se partagent toute la zone.
  const shares = groupShares(area.groups);

  return (
    <section className={`dock dock-${side}`} style={style}>
      <Resizer side={side} />
      {open.map(({ g, index }, i) => (
        <Fragment key={g.panels.join('+')}>
          {i > 0 && <GroupSplitter side={side} first={open[i - 1].index} second={index} />}
          <DockGroupView side={side} group={g} index={index} share={shares[i]} tab={tab} />
        </Fragment>
      ))}
    </section>
  );
}

function DockGroupView({
  side,
  group,
  index,
  share,
  tab,
}: {
  side: DockSide;
  group: DockGroup;
  index: number;
  /** Part de la zone occupée par le groupe (0 à 1). */
  share: number;
  tab: ViewTab;
}) {
  const hideGroup = useLayout((s) => s.hideGroup);
  const t = useT();
  const Panel = PANELS[group.active].component;

  return (
    <div className="dock-group" data-side={side} data-group={index} style={{ flexGrow: share }}>
      <header className="dock-head">
        <div className="dock-tabs">
          {group.panels.map((id) => (
            <DockTab key={id} id={id} active={id === group.active} />
          ))}
        </div>
        <PanelMenu panel={group.active} side={side} group={group} index={index} />
        <button
          className="icon-btn small"
          title={t('dock.hidePanel')}
          onClick={() => hideGroup(side, index)}
        >
          <X size={14} />
        </button>
      </header>
      <div className="dock-body">
        <Panel tab={tab} side={side} />
      </div>
    </div>
  );
}

/**
 * Onglet de panneau. Un clic l'active ; un glisser le déplace (autre zone, autre groupe,
 * ou superposé à un groupe). Le glisser utilise les évènements pointeur plutôt que le
 * drag & drop HTML5, perturbé dans Tauri sous Windows quand le dépôt de fichiers est activé.
 */
function DockTab({ id, active }: { id: PanelId; active: boolean }) {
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
      else if (!dragging) setActive(id);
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
  { side: 'bottom', label: 'dock.dockBottom', icon: PanelBottom },
  { side: 'footer', label: 'dock.dockFooter', icon: ArrowDownToLine },
];

/** Alternative au glisser-déposer : déplacer le panneau par un menu. */
function PanelMenu({
  panel,
  side,
  group,
  index,
}: {
  panel: PanelId;
  side: DockSide;
  group: DockGroup;
  index: number;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const move = useLayout((s) => s.move);
  const t = useT();
  const run = (action: () => void) => {
    action();
    setAnchor(null);
  };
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
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={220}>
          <h4>{t(PANELS[panel].titleKey)}</h4>
          <div className="menu">
            {group.panels.length > 1 && (
              <button
                className="btn ghost small"
                onClick={() => run(() => move(panel, { side, place: 'after', group: index }))}
              >
                {isHorizontal(side) ? <Columns2 size={13} /> : <Rows2 size={13} />}{' '}
                {t(isHorizontal(side) ? 'dock.splitBeside' : 'dock.splitStacked')}
              </button>
            )}
            {MOVES.filter((m) => m.side !== side).map(({ side: target, label, icon: Icon }) => (
              <button
                key={target}
                className="btn ghost small"
                onClick={() => run(() => move(panel, { side: target, place: 'area' }))}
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

/** Place gardée par la grille quand on agrandit une zone : largeur, hauteur des lignes. */
const KEEP_WIDTH = 240;
const KEEP_HEIGHT = 90;

/**
 * Taille maximale de la zone : la sienne plus ce que la grille peut céder (elle garde de
 * quoi afficher quelques colonnes ou lignes). Mesurée au début du glisser : pas de plafond
 * fixe, un grand écran laisse un panneau Détail très large.
 */
function maxSize(side: DockSide, dock: HTMLElement) {
  const size = (el: Element | null, vertical: boolean) =>
    el ? (vertical ? el.getBoundingClientRect().height : el.getBoundingClientRect().width) : 0;
  const own = size(dock, isHorizontal(side));
  switch (side) {
    case 'left':
    case 'right':
      return own + size(document.querySelector('.workspace .center'), false) - KEEP_WIDTH;
    case 'bottom': {
      const center = document.querySelector('.workspace .center');
      const table = center?.querySelector('.table-wrap');
      return own + (table ? size(table, true) : size(center, true) - own - 120) - KEEP_HEIGHT;
    }
    case 'footer':
      return own + size(document.querySelector('.workspace-row'), true) - KEEP_HEIGHT * 2;
  }
}

/** Poignée de redimensionnement de la zone, sur son bord intérieur. */
function Resizer({ side }: { side: DockSide }) {
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const horizontal = isHorizontal(side);
    const start = horizontal ? e.clientY : e.clientX;
    const startSize = useLayout.getState().areas[side].size;
    const max = maxSize(side, e.currentTarget.parentElement!);
    const stop = beginDrag(e.currentTarget, horizontal ? 'row' : 'col');

    const move = (ev: PointerEvent) => {
      const delta = (horizontal ? ev.clientY : ev.clientX) - start;
      useLayout
        .getState()
        .resize(side, side === 'left' ? startSize + delta : startSize - delta, max);
    };
    const up = () => {
      stop();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return <div className={`dock-resizer dock-resizer-${side}`} onPointerDown={onPointerDown} />;
}

/**
 * Poignée entre deux groupes ouverts d'une zone : répartit leur place. Les groupes sont
 * mesurés au début du glisser ; la part du premier suit le pointeur.
 */
function GroupSplitter({ side, first, second }: { side: DockSide; first: number; second: number }) {
  const t = useT();
  const vertical = !isHorizontal(side);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const before = handle.previousElementSibling!.getBoundingClientRect();
    const after = handle.nextElementSibling!.getBoundingClientRect();
    const start = vertical ? before.top : before.left;
    const length = vertical ? after.bottom - before.top : after.right - before.left;
    const stop = beginDrag(handle, vertical ? 'row' : 'col');

    const move = (ev: PointerEvent) =>
      useLayout
        .getState()
        .resizeGroups(side, first, second, ((vertical ? ev.clientY : ev.clientX) - start) / length);
    const up = () => {
      stop();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div
      className={`dock-split ${vertical ? 'stacked' : 'beside'}`}
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      title={t('dock.resizeGroups')}
      onPointerDown={onPointerDown}
      onDoubleClick={() => useLayout.getState().resizeGroups(side, first, second, 0.5)}
    />
  );
}

/** Début d'un redimensionnement : poignée en surbrillance, curseur sur toute la page. */
function beginDrag(handle: HTMLElement, direction: 'row' | 'col') {
  handle.classList.add('dragging');
  document.body.classList.add(`resizing-${direction}`);
  return () => {
    handle.classList.remove('dragging');
    document.body.classList.remove(`resizing-${direction}`);
  };
}
