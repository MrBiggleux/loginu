import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronUp,
  Columns2,
  PanelBottom,
  RotateCcw,
  Rows2,
  SquareStack,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, useRef, useState, type CSSProperties } from 'react';
import { useT, type MessageKey } from '../../i18n';
import {
  groupActive,
  groupPanels,
  horizontal,
  locate,
  visibleGroups,
  zoneVisible,
  ZONES,
  type DockGroup,
  type DockTarget,
  type PanelId,
  type Zone,
} from '../../lib/docking';
import { beginDrag, useDrag, useDropSurface, useDropTarget } from '../../store/drag';
import { DEFAULT_SIZES, GROUP_RATIO_LIMITS, useLayout } from '../../store/layout';
import type { ViewTab } from '../../store/views';
import { Popover } from '../Popover';
import { MenuItem } from '../ui';
import { PANELS } from './panels';

/** Icône de chaque zone (menu d'un onglet, guides de dépôt). */
const ZONE_ICONS: Record<Zone, LucideIcon> = {
  left: ArrowLeftToLine,
  right: ArrowRightToLine,
  bottom: PanelBottom,
  footer: ArrowDownToLine,
};

const DOCK_LABELS: Record<Zone, MessageKey> = {
  left: 'dock.dockLeft',
  right: 'dock.dockRight',
  bottom: 'dock.dockBottom',
  footer: 'dock.dockFooter',
};

/**
 * Zone d'ancrage (gauche, droite, sous la grille ou bas de la fenêtre) : ses groupes
 * d'onglets, superposés sur les côtés ou côte à côte en bas, séparés par des poignées, et
 * la poignée de redimensionnement de la zone.
 */
export function DockZone({ zone, tab }: { zone: Zone; tab: ViewTab }) {
  const docking = useLayout((s) => s.docking);
  const size = useLayout((s) => s.sizes[zone]);
  if (!zoneVisible(docking, zone)) return null;

  const row = horizontal(zone);
  const groups = visibleGroups(docking, zone);
  // Astuce CSS : des `flex-grow` dont la somme est inférieure à 1 ne distribuent qu'une
  // partie de la place libre ; les parts, normalisées, se partagent toute la zone.
  const total = groups.reduce((sum, g) => sum + g.weight, 0);
  const style: CSSProperties = row ? { height: size } : { width: size };

  return (
    <section className={`dock dock-${zone}`} style={style}>
      <Resizer zone={zone} />
      {groups.map((group, i) => {
        const active = groupActive(docking, group);
        const Panel = active ? PANELS[active].component : null;
        return (
          <Fragment key={group.id}>
            {i > 0 && <GroupSplitter zone={zone} a={groups[i - 1]} b={group} />}
            <div className="dock-group" style={{ flexGrow: total > 0 ? group.weight / total : 1 }}>
              <header className="dock-head">
                <GroupTabs group={group} />
                <HideButton zone={zone} group={group} />
              </header>
              <div className="dock-body">
                {Panel && active && <Panel key={active} tab={tab} side={zone} />}
              </div>
              <GroupGuides zone={zone} group={group} />
            </div>
          </Fragment>
        );
      })}
    </section>
  );
}

/**
 * Bouton de fermeture d'un groupe : replie la zone s'il y est seul (la barre d'activité la
 * rouvre telle quelle), sinon ferme le groupe (ses panneaux se rouvriront à cette place).
 */
function HideButton({ zone, group }: { zone: Zone; group: DockGroup }) {
  const t = useT();
  const alone = useLayout((s) => visibleGroups(s.docking, zone).length <= 1);
  const title = t(alone ? 'dock.collapse' : 'dock.closeGroup');
  return (
    <button
      className="icon-btn small"
      title={title}
      aria-label={title}
      onClick={() => useLayout.getState().closeGroup(zone, group.id)}
    >
      <X size={14} />
    </button>
  );
}

/**
 * Onglets d'un groupe : un clic affiche le panneau, un glisser l'ancre ailleurs (guides de
 * dépôt), un clic droit ouvre son menu. La barre d'onglets reçoit aussi un panneau déposé,
 * à la position marquée (pour réordonner les onglets).
 */
function GroupTabs({ group }: { group: DockGroup }) {
  const t = useT();
  const docking = useLayout((s) => s.docking);
  const panels = groupPanels(docking, group);
  const active = groupActive(docking, group);
  const surfaceId = `dock-tabs:${group.id}`;
  const target = useDropTarget<number>(surfaceId);
  const [menu, setMenu] = useState<{ panel: PanelId; x: number; y: number } | null>(null);

  useDropSurface<number>(surfaceId, {
    over: (x) => {
      const strip = document.querySelector(`[data-drop-surface="${surfaceId}"]`);
      const tabs = [...(strip?.querySelectorAll<HTMLElement>('[data-panel-tab]') ?? [])];
      // Avant le premier onglet dont le milieu est à droite du pointeur, sinon à la fin.
      const at = tabs.findIndex((el) => {
        const rect = el.getBoundingClientRect();
        return x < rect.left + rect.width / 2;
      });
      return at < 0 ? group.panels.length : group.panels.indexOf(panels[at]);
    },
    drop: (data, index) => useLayout.getState().move(data.panel, { group: group.id, index }),
  });

  return (
    <div
      className={`dock-tabs${target !== null ? ' drop' : ''}`}
      role="tablist"
      data-drop-surface={surfaceId}
    >
      {panels.map((panel) => {
        const { titleKey, icon: Icon } = PANELS[panel];
        const marker = target !== null && group.panels.indexOf(panel) === target;
        return (
          <button
            key={panel}
            role="tab"
            data-panel-tab={panel}
            aria-selected={active === panel}
            className={`dock-tab${active === panel ? ' active' : ''}${marker ? ' drop-before' : ''}`}
            title={t('dock.tabHint')}
            onClick={() => useLayout.getState().show(panel)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ panel, x: e.clientX, y: e.clientY });
            }}
            onPointerDown={(e) => beginDrag(e, { kind: 'panel', panel })}
          >
            <Icon size={13} />
            <span className="dock-tab-label">{t(titleKey)}</span>
          </button>
        );
      })}
      {target !== null && target >= group.panels.length && <span className="dock-tab-marker" />}
      {menu && <PanelMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Menu d'un onglet (clic droit) : l'ancrer ailleurs, le fermer, replier sa zone. */
function PanelMenu({
  panel,
  x,
  y,
  onClose,
}: {
  panel: PanelId;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const t = useT();
  const { docking, move, hide, collapse, resetLayout } = useLayout.getState();
  const { zone, group } = locate(docking, panel);
  const run = (action: () => void) => () => {
    action();
    onClose();
  };
  return (
    <Popover anchor={{ x, y: y - 6 }} onClose={onClose} width={250}>
      <h4>{t(PANELS[panel].titleKey)}</h4>
      <div className="menu">
        {ZONES.map((z) => {
          const Icon = ZONE_ICONS[z];
          return (
            <MenuItem
              key={z}
              icon={z === zone ? <Check size={13} /> : <Icon size={13} />}
              label={t(DOCK_LABELS[z])}
              disabled={z === zone}
              onClick={run(() => move(panel, { zone: z }))}
            />
          );
        })}
        <MenuItem
          icon={horizontal(zone) ? <Columns2 size={13} /> : <Rows2 size={13} />}
          label={t(horizontal(zone) ? 'dock.splitBeside' : 'dock.splitStacked')}
          disabled={group.panels.length < 2}
          onClick={run(() => move(panel, { group: group.id, split: 'after' }))}
        />
        <div className="menu-separator" />
        <MenuItem icon={<X size={13} />} label={t('dock.close')} onClick={run(() => hide(panel))} />
        <MenuItem
          icon={<ChevronsDownUp size={13} />}
          label={t('dock.collapse')}
          onClick={run(() => collapse(zone))}
        />
        <div className="menu-separator" />
        <MenuItem
          icon={<RotateCcw size={13} />}
          label={t('dock.reset')}
          onClick={run(resetLayout)}
        />
      </div>
    </Popover>
  );
}

type Place = 'before' | 'tabs' | 'after';

/**
 * Guides d'un groupe pendant le glisser d'un onglet : au centre, l'ajouter à ses onglets ;
 * de part et d'autre, ouvrir un nouveau groupe à côté (à gauche / à droite en bas,
 * au-dessus / au-dessous sur les côtés). La place visée se dessine en transparence.
 */
function GroupGuides({ zone, group }: { zone: Zone; group: DockGroup }) {
  const dragging = useDrag((s) => s.data !== null);
  const prefix = `dock-group:${group.id}:`;
  const target = useDrag((s) =>
    s.surface?.startsWith(prefix) ? (s.surface.slice(prefix.length) as Place) : null,
  );
  if (!dragging) return null;
  const row = horizontal(zone);
  return (
    <div className={`group-guides ${row ? 'row' : 'column'}`}>
      {target && <div className={`group-preview ${target}`} />}
      <div className="group-compass">
        {(['before', 'tabs', 'after'] as const).map((place) => (
          <GroupGuide key={place} prefix={prefix} place={place} group={group.id} row={row} />
        ))}
      </div>
    </div>
  );
}

function GroupGuide({
  prefix,
  place,
  group,
  row,
}: {
  prefix: string;
  place: Place;
  group: string;
  row: boolean;
}) {
  const t = useT();
  const id = `${prefix}${place}`;
  const active = useDrag((s) => s.surface === id);
  const target: DockTarget = place === 'tabs' ? { group } : { group, split: place };
  useDropSurface<Place>(id, {
    over: () => place,
    drop: (data) => useLayout.getState().move(data.panel, target),
  });
  const before = place === 'before';
  const Icon =
    place === 'tabs'
      ? SquareStack
      : row
        ? before
          ? ChevronLeft
          : ChevronRight
        : before
          ? ChevronUp
          : ChevronDown;
  const label: MessageKey =
    place === 'tabs'
      ? 'dock.dropTab'
      : row
        ? before
          ? 'dock.dropLeft'
          : 'dock.dropRight'
        : before
          ? 'dock.dropAbove'
          : 'dock.dropBelow';
  return (
    <div
      className={`dock-guide small${active ? ' active' : ''}`}
      data-drop-surface={id}
      title={t(label)}
      aria-label={t(label)}
    >
      <Icon size={15} />
    </div>
  );
}

/**
 * Guides de dépôt pendant le glisser d'un onglet, comme Visual Studio : une flèche au bord
 * gauche, droit et bas de l'espace de travail (tout en bas : sur toute la largeur), et une
 * boussole au centre (en bas : sous la grille) ; la zone visée se dessine en transparence
 * avant le dépôt, et le nom du panneau suit le pointeur.
 */
export function DockGuides() {
  const t = useT();
  const data = useDrag((s) => s.data);
  const x = useDrag((s) => s.x);
  const y = useDrag((s) => s.y);
  const target = useDrag((s) =>
    s.surface?.startsWith('dock-guide:') ? (s.target as Zone | null) : null,
  );
  const sizes = useLayout((s) => s.sizes);
  const docking = useLayout((s) => s.docking);
  if (!data) return null;

  const shown = (zone: Zone) => (zoneVisible(docking, zone) ? sizes[zone] : 0);
  // Aperçu de la zone visée, à sa place réelle.
  const preview = (zone: Zone): CSSProperties => {
    const footer = shown('footer');
    switch (zone) {
      case 'footer':
        return { height: sizes.footer };
      case 'bottom':
        return {
          height: sizes.bottom,
          left: shown('left') + 4,
          right: shown('right') + 4,
          bottom: footer + 4,
        };
      default:
        return { width: sizes[zone], bottom: footer + 4 };
    }
  };
  const { titleKey, icon: Icon } = PANELS[data.panel];

  return (
    <div className="dock-guides">
      {target && <div key={target} className={`dock-preview ${target}`} style={preview(target)} />}
      {(['left', 'right', 'footer'] as const).map((zone) => (
        <Guide key={zone} zone={zone} edge active={target === zone} />
      ))}
      <div className="dock-compass" aria-label={t('dock.dockHere')}>
        {(['left', 'bottom', 'right'] as const).map((zone) => (
          <Guide key={zone} zone={zone} active={target === zone} />
        ))}
      </div>
      <div className="drag-ghost" style={{ left: x + 12, top: y + 12 }}>
        <Icon size={13} /> {t(titleKey)}
      </div>
    </div>
  );
}

function Guide({ zone, edge = false, active }: { zone: Zone; edge?: boolean; active: boolean }) {
  const t = useT();
  const id = `dock-guide:${zone}:${edge ? 'edge' : 'center'}`;
  useDropSurface<Zone>(id, {
    over: () => zone,
    drop: (data) => useLayout.getState().move(data.panel, { zone }),
  });
  const Icon = ZONE_ICONS[zone];
  return (
    <div
      className={`dock-guide ${zone}${edge ? ' edge' : ''}${active ? ' active' : ''}`}
      data-drop-surface={id}
      title={t(DOCK_LABELS[zone])}
    >
      <Icon size={18} />
    </div>
  );
}

/**
 * Poignée entre deux groupes d'une zone : partage leur place (glisser, flèches du clavier,
 * double-clic pour une part égale).
 */
function GroupSplitter({ zone, a, b }: { zone: Zone; a: DockGroup; b: DockGroup }) {
  const t = useT();
  const row = horizontal(zone);
  // Astuce React : une ref garde l'état du glissement sans redessiner à chaque pixel.
  const drag = useRef<{ start: number; size: number } | null>(null);
  const share = a.weight / (a.weight + b.weight);
  const resize = (fraction: number) => {
    const [min, max] = GROUP_RATIO_LIMITS;
    const total = a.weight + b.weight;
    const first = Math.min(max, Math.max(min, fraction)) * total;
    useLayout.getState().resizeGroups({ [a.id]: first, [b.id]: total - first });
  };
  return (
    <div
      className={`dock-split ${row ? 'beside' : 'stacked'}`}
      role="separator"
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(share * 100)}
      tabIndex={0}
      title={t('dock.resizeGroups')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('dragging');
        // Place des deux groupes : de part et d'autre de la poignée.
        const before = e.currentTarget.previousElementSibling?.getBoundingClientRect();
        const after = e.currentTarget.nextElementSibling?.getBoundingClientRect();
        const size = row
          ? (before?.width ?? 0) + (after?.width ?? 0)
          : (before?.height ?? 0) + (after?.height ?? 0);
        drag.current = { start: (row ? e.clientX : e.clientY) - share * size, size };
        document.body.classList.add(row ? 'resizing-col' : 'resizing-row');
      }}
      onPointerMove={(e) => {
        if (!drag.current?.size) return;
        resize(((row ? e.clientX : e.clientY) - drag.current.start) / drag.current.size);
      }}
      onPointerUp={(e) => {
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        e.currentTarget.classList.remove('dragging');
        document.body.classList.remove('resizing-col', 'resizing-row');
      }}
      onDoubleClick={() => resize(0.5)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03;
        const more = row ? 'ArrowRight' : 'ArrowDown';
        const less = row ? 'ArrowLeft' : 'ArrowUp';
        if (e.key === more) resize(share + step);
        else if (e.key === less) resize(share - step);
        else if (e.key === 'Home' || e.key === 'Enter') resize(0.5);
        else return;
        e.preventDefault();
      }}
    />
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
function maxSize(zone: Zone, dock: HTMLElement) {
  const size = (el: Element | null, vertical: boolean) =>
    el ? (vertical ? el.getBoundingClientRect().height : el.getBoundingClientRect().width) : 0;
  const own = size(dock, horizontal(zone));
  switch (zone) {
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

/** Poignée de redimensionnement de la zone, sur son bord intérieur (double-clic : d'origine). */
function Resizer({ zone }: { zone: Zone }) {
  const t = useT();
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const row = horizontal(zone);
    const start = row ? e.clientY : e.clientX;
    const startSize = useLayout.getState().sizes[zone];
    const max = maxSize(zone, handle.parentElement!);
    handle.classList.add('dragging');
    document.body.classList.add(row ? 'resizing-row' : 'resizing-col');

    const move = (ev: PointerEvent) => {
      const delta = (row ? ev.clientY : ev.clientX) - start;
      useLayout
        .getState()
        .resize(zone, zone === 'left' ? startSize + delta : startSize - delta, max);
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

  return (
    <div
      className={`dock-resizer dock-resizer-${zone}`}
      title={t('dock.resizeZone')}
      onPointerDown={onPointerDown}
      onDoubleClick={() => useLayout.getState().resize(zone, DEFAULT_SIZES[zone])}
    />
  );
}
