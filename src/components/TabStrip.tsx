import { FolderPlus, Group, Pencil, Plus, Ungroup, X } from 'lucide-react';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { shortcutLabel } from '../lib/shortcuts';
import { TAB_GROUP_COLORS, type TabGroup } from '../store/tabGroups';
import { tabTitle, useViews, type ViewTab } from '../store/views';
import { Popover } from './Popover';

/** Distance (px) à parcourir avant qu'un clic sur un onglet devienne un glisser. */
const DRAG_THRESHOLD = 5;

type Dragged = { kind: 'tab'; id: number } | { kind: 'group'; id: string };

interface DropTarget {
  beforeId: number | null;
  /** L'onglet est déposé juste après l'étiquette de ce groupe : il le rejoint. */
  chipOf?: string;
  /** Position de l'indicateur, relative à la barre d'onglets. */
  x: number;
}

interface DragState {
  item: Dragged;
  label: string;
  x: number;
  y: number;
  target: DropTarget | null;
}

/**
 * Barre d'onglets : groupes d'onglets façon Chromium (étiquette colorée, repli),
 * réordonnancement par glisser-déposer, menus contextuels.
 */
export function TabStrip() {
  const tabs = useViews((s) => s.tabs);
  const groups = useViews((s) => s.tabGroups);
  const activeId = useViews((s) => s.activeId);
  const t = useT();
  const nav = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** Un glisser se termine par un clic : il ne doit pas activer l'onglet. */
  const justDragged = useRef(false);

  /** Cible de dépôt sous le pointeur, parmi les onglets et étiquettes visibles. */
  const targetAt = (x: number, item: Dragged): DropTarget | null => {
    const strip = nav.current;
    if (!strip) return null;
    const box = strip.getBoundingClientRect();
    const toLocal = (px: number) => px - box.left + strip.scrollLeft;
    const elements = [...strip.querySelectorAll<HTMLElement>('[data-tab-id], [data-chip]')].filter(
      (el) =>
        item.kind === 'tab'
          ? el.dataset.tabId !== String(item.id)
          : el.dataset.chip !== item.id && el.dataset.group !== item.id,
    );
    const index = elements.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return x < r.left + r.width / 2;
    });
    if (index < 0) {
      const last = elements[elements.length - 1];
      return { beforeId: null, x: last ? toLocal(last.getBoundingClientRect().right) + 1 : 4 };
    }
    const el = elements[index];
    const left = toLocal(el.getBoundingClientRect().left) - 2;
    if (el.dataset.chip) {
      const first = tabs.find((tab) => tab.groupId === el.dataset.chip);
      return { beforeId: first?.id ?? null, x: left };
    }
    const prev = elements[index - 1];
    return { beforeId: Number(el.dataset.tabId), chipOf: prev?.dataset.chip, x: left };
  };

  const startDrag = (e: React.PointerEvent, item: Dragged, label: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;

    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD)
        return;
      dragging = true;
      setDrag({ item, label, x: ev.clientX, y: ev.clientY, target: targetAt(ev.clientX, item) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!dragging) return;
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false));
      const target = targetAt(ev.clientX, item);
      const { dropTab, dropTabGroup } = useViews.getState();
      if (target && item.kind === 'tab') dropTab(item.id, target.beforeId, target.chipOf);
      if (target && item.kind === 'group') dropTabGroup(item.id, target.beforeId);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Les onglets d'un groupe sont contigus : on les rend ensemble, après leur étiquette.
  const segments: { group: TabGroup | null; tabs: ViewTab[] }[] = [];
  for (const tab of tabs) {
    const group = groups.find((g) => g.id === tab.groupId) ?? null;
    const last = segments[segments.length - 1];
    if (last && group && last.group?.id === group.id) last.tabs.push(tab);
    else segments.push({ group, tabs: [tab] });
  }

  const renderTab = (tab: ViewTab) => (
    <Tab
      key={tab.id}
      tab={tab}
      active={tab.id === activeId}
      dragging={drag?.item.kind === 'tab' && drag.item.id === tab.id}
      renaming={renaming === tab.id}
      onRenameEnd={() => setRenaming(null)}
      onRename={() => setRenaming(tab.id)}
      onGroupCreated={setEditing}
      onPointerDown={(e) => startDrag(e, { kind: 'tab', id: tab.id }, tabTitle(tab, t))}
      wasDragged={() => justDragged.current}
    />
  );

  return (
    <nav className="tabs" ref={nav}>
      {segments.map((segment, i) =>
        segment.group ? (
          <div
            key={segment.group.id}
            className={`tab-group${segment.group.collapsed ? ' collapsed' : ''}${
              drag?.item.kind === 'group' && drag.item.id === segment.group.id ? ' dragging' : ''
            }`}
            style={{ '--group-color': `var(--tg-${segment.group.color})` } as React.CSSProperties}
          >
            <GroupChip
              group={segment.group}
              count={segment.tabs.length}
              editing={editing === segment.group.id}
              onEdit={(open) => setEditing(open ? segment.group!.id : null)}
              onPointerDown={(e) =>
                startDrag(
                  e,
                  { kind: 'group', id: segment.group!.id },
                  segment.group!.name || t('tabGroups.unnamed'),
                )
              }
              wasDragged={() => justDragged.current}
            />
            {!segment.group.collapsed && segment.tabs.map(renderTab)}
          </div>
        ) : (
          <Fragment key={`free-${i}`}>{segment.tabs.map(renderTab)}</Fragment>
        ),
      )}
      <button
        className="icon-btn small new-tab"
        title={t('titlebar.newTab', { shortcut: shortcutLabel('newTab', t) })}
        onClick={() => useViews.getState().newTab()}
      >
        <Plus size={15} />
      </button>
      {drag?.target && <div className="tab-drop" style={{ left: drag.target.x }} />}
      {drag &&
        createPortal(
          <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 10 }}>
            {drag.label}
          </div>,
          document.body,
        )}
    </nav>
  );
}

interface TabProps {
  tab: ViewTab;
  active: boolean;
  dragging: boolean;
  renaming: boolean;
  onRename: () => void;
  onRenameEnd: () => void;
  onGroupCreated: (groupId: string) => void;
  onPointerDown: (e: React.PointerEvent) => void;
  wasDragged: () => boolean;
}

/**
 * Un onglet : clic pour l'activer, double-clic pour le renommer, clic molette pour le
 * fermer, clic droit pour son menu, glisser pour le déplacer.
 */
function Tab({ tab, active, dragging, renaming, onRename, onRenameEnd, ...props }: TabProps) {
  const { activate, closeTab, rename } = useViews.getState();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const t = useT();
  const title = tabTitle(tab, t);

  return (
    <div
      data-tab-id={tab.id}
      data-group={tab.groupId}
      className={`tab${active ? ' active' : ''}${dragging ? ' dragging' : ''}`}
      onPointerDown={props.onPointerDown}
      onClick={() => !props.wasDragged() && activate(tab.id)}
      onDoubleClick={onRename}
      onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      title={
        tab.sources.length ? tab.sources.map((s) => s.path).join('\n') : t('titlebar.renameHint')
      }
    >
      <span className={`dot live${tab.live && tab.sources.length ? '' : ' paused'}`} />
      {renaming ? (
        <input
          className="tab-input"
          autoFocus
          defaultValue={title}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            rename(tab.id, e.target.value);
            onRenameEnd();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') onRenameEnd();
          }}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <span className="name">{title}</span>
      )}
      <button
        className="icon-btn small"
        onClick={(e) => {
          e.stopPropagation();
          void closeTab(tab.id);
        }}
        aria-label={t('titlebar.closeTab')}
      >
        <X size={13} />
      </button>
      {menu && (
        <TabMenu
          tab={tab}
          anchor={menu}
          onClose={() => setMenu(null)}
          onRename={onRename}
          onGroupCreated={props.onGroupCreated}
        />
      )}
    </div>
  );
}

function MenuItem({
  icon,
  children,
  onClick,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button className="btn ghost small" onClick={onClick}>
      {icon}
      {children}
    </button>
  );
}

/** Menu contextuel d'un onglet : renommer, groupes, fermer. */
function TabMenu({
  tab,
  anchor,
  onClose,
  onRename,
  onGroupCreated,
}: {
  tab: ViewTab;
  anchor: { x: number; y: number };
  onClose: () => void;
  onRename: () => void;
  onGroupCreated: (groupId: string) => void;
}) {
  const t = useT();
  const groups = useViews((s) => s.tabGroups);
  const tabs = useViews((s) => s.tabs);
  const store = useViews.getState();
  const others = groups.filter((g) => g.id !== tab.groupId);
  const index = tabs.findIndex((x) => x.id === tab.id);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={250}>
      <div className="menu" onClick={(e) => e.stopPropagation()}>
        <MenuItem icon={<Pencil size={13} />} onClick={run(onRename)}>
          {t('tabs.rename')}
        </MenuItem>
        <div className="menu-separator" />
        <MenuItem
          icon={<FolderPlus size={13} />}
          onClick={run(() => onGroupCreated(store.createTabGroup(tab.id)))}
        >
          {t('tabGroups.addToNew')}
        </MenuItem>
        {others.length > 0 && <div className="menu-label">{t('tabGroups.addTo')}</div>}
        {others.map((g) => (
          <MenuItem
            key={g.id}
            icon={<span className="group-dot" style={{ background: `var(--tg-${g.color})` }} />}
            onClick={run(() => store.addTabToGroup(tab.id, g.id))}
          >
            {g.name || t('tabGroups.unnamed')}
          </MenuItem>
        ))}
        {tab.groupId && (
          <MenuItem
            icon={<Ungroup size={13} />}
            onClick={run(() => store.removeTabFromGroup(tab.id))}
          >
            {t('tabGroups.remove')}
          </MenuItem>
        )}
        <div className="menu-separator" />
        <MenuItem icon={<X size={13} />} onClick={run(() => void store.closeTab(tab.id))}>
          {t('tabs.close')}
        </MenuItem>
        {tabs.length > 1 && (
          <MenuItem
            onClick={run(
              () => void store.closeTabs(tabs.filter((x) => x.id !== tab.id).map((x) => x.id)),
            )}
          >
            {t('tabs.closeOthers')}
          </MenuItem>
        )}
        {index < tabs.length - 1 && (
          <MenuItem
            onClick={run(() => void store.closeTabs(tabs.slice(index + 1).map((x) => x.id)))}
          >
            {t('tabs.closeRight')}
          </MenuItem>
        )}
      </div>
    </Popover>
  );
}

interface ChipProps {
  group: TabGroup;
  count: number;
  editing: boolean;
  onEdit: (open: boolean) => void;
  onPointerDown: (e: React.PointerEvent) => void;
  wasDragged: () => boolean;
}

/** Étiquette d'un groupe : clic pour le replier, clic droit pour le modifier. */
function GroupChip({ group, count, editing, onEdit, onPointerDown, wasDragged }: ChipProps) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const { toggleTabGroup } = useViews.getState();
  const t = useT();

  return (
    <>
      <div
        ref={setElement}
        data-chip={group.id}
        className={`tab-chip${group.name ? '' : ' unnamed'}`}
        title={t('tabGroups.chipHint')}
        onPointerDown={onPointerDown}
        onClick={() => !wasDragged() && toggleTabGroup(group.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          onEdit(true);
        }}
      >
        {group.name}
        {group.collapsed && <span className="chip-count">{count}</span>}
      </div>
      {editing && element && (
        <GroupEditor group={group} anchor={element} onClose={() => onEdit(false)} />
      )}
    </>
  );
}

/** Nom, couleur et actions d'un groupe d'onglets. */
function GroupEditor({
  group,
  anchor,
  onClose,
}: {
  group: TabGroup;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const t = useT();
  const store = useViews.getState();
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={300}>
      <input
        className="input"
        autoFocus
        placeholder={t('tabGroups.namePlaceholder')}
        value={group.name}
        onChange={(e) => store.updateTabGroup(group.id, { name: e.target.value })}
        onKeyDown={(e) => e.key === 'Enter' && onClose()}
        style={{ width: '100%' }}
      />
      <div className="group-colors">
        {TAB_GROUP_COLORS.map((color) => (
          <button
            key={color}
            className={`swatch${color === group.color ? ' active' : ''}`}
            style={{ background: `var(--tg-${color})` }}
            title={t(`tabGroups.colors.${color}`)}
            aria-label={t(`tabGroups.colors.${color}`)}
            onClick={() => store.updateTabGroup(group.id, { color })}
          />
        ))}
      </div>
      <div className="menu">
        <MenuItem icon={<Plus size={13} />} onClick={run(() => void store.newTab(group.id))}>
          {t('tabGroups.newTab')}
        </MenuItem>
        <MenuItem icon={<Group size={13} />} onClick={run(() => store.toggleTabGroup(group.id))}>
          {group.collapsed ? t('tabGroups.expand') : t('tabGroups.collapse')}
        </MenuItem>
        <MenuItem icon={<Ungroup size={13} />} onClick={run(() => store.ungroupTabs(group.id))}>
          {t('tabGroups.ungroup')}
        </MenuItem>
        <MenuItem
          icon={<X size={13} />}
          onClick={run(
            () =>
              void store.closeTabs(
                useViews
                  .getState()
                  .tabs.filter((x) => x.groupId === group.id)
                  .map((x) => x.id),
              ),
          )}
        >
          {t('tabGroups.close')}
        </MenuItem>
      </div>
    </Popover>
  );
}
