import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDownToLine, Copy, Filter, FilterX, ListTree, Timer } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useGroupRows, type GroupRange } from '../hooks/useGroupRows';
import { useRows } from '../hooks/useRows';
import { backend } from '../lib/backend';
import { rowHeight } from '../hooks/useTheme';
import { useT } from '../i18n';
import { columnLabel } from '../lib/labels';
import { sourceColor } from '../lib/presets';
import { compileRules, levelTone, styleToCss, type RowFormat } from '../lib/rules';
import { splitHighlights } from '../lib/text';
import { durationLabel, timeWindow, TIME_GROUP } from '../lib/timeWindow';
import { isModKey } from '../lib/shortcuts';
import {
  PARSER_COLUMN,
  SOURCE_COLUMN,
  type Column,
  type GroupInfo,
  type LogRow,
  type Range16,
} from '../lib/types';
import { useLayout } from '../store/layout';
import { isColumnVisible, useSettings } from '../store/settings';
import { isGroupOpen, useViews, type ViewTab } from '../store/views';
import { FilterEditor } from './FilterBar';
import { GroupHeaderRow, GroupMenu } from './GroupRow';
import { Popover } from './Popover';

const DEFAULT_WIDTHS: Record<string, number> = {
  [SOURCE_COLUMN]: 170,
  [PARSER_COLUMN]: 150,
  timestamp: 215,
  level: 84,
  thread: 110,
  logger: 200,
};
const LINE_WIDTH = 64;

interface VisibleColumn extends Column {
  /** Index de la colonne dans `row.cells`. */
  index: number;
}

interface MenuState {
  x: number;
  y: number;
  row: LogRow;
  column: VisibleColumn;
}

/** Liste « à plat » d'une vue groupée : un en-tête par groupe, suivi de ses lignes s'il est déplié. */
interface GroupLayout {
  /** Position de l'en-tête de chaque groupe. */
  starts: number[];
  open: boolean[];
  count: number;
}

function groupLayout(tab: ViewTab): GroupLayout {
  const starts: number[] = [];
  const open: boolean[] = [];
  let count = 0;
  for (const group of tab.groups) {
    const isOpen = isGroupOpen(tab, group);
    starts.push(count);
    open.push(isOpen);
    count += 1 + (isOpen ? group.count : 0);
  }
  return { starts, open, count };
}

/** Groupe et rang (-1 : l'en-tête) de la position `flat`. */
function itemAt(layout: GroupLayout, flat: number) {
  let lo = 0;
  let hi = layout.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.starts[mid] <= flat) lo = mid;
    else hi = mid - 1;
  }
  return { group: lo, index: flat - layout.starts[lo] - 1 };
}

export function LogTable({ tab }: { tab: ViewTab }) {
  const settings = useSettings();
  const t = useT();
  const { select, setFollow } = useViews.getState();
  const scroller = useRef<HTMLDivElement>(null);
  const [selectedPos, setSelectedPos] = useState<number | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ x: number; y: number; group: GroupInfo } | null>(
    null,
  );
  /** Défilement en attente vers une ligne d'un groupe qu'on vient de déplier. */
  const [pendingScroll, setPendingScroll] = useState<number | null>(null);
  const height = rowHeight(settings.fontSize, settings.density);
  const matched = tab.stats.matched;
  const grouped = !!tab.grouping;
  const layout = useMemo(() => (grouped ? groupLayout(tab) : null), [grouped, tab]);

  const columns: VisibleColumn[] = useMemo(
    () =>
      tab.columns
        .map((c, index) => ({ ...c, index }))
        .filter((c) => isColumnVisible(settings, c.name, c.kind)),
    [tab.columns, settings],
  );
  // La colonne « message » (ou la dernière) prend la place restante.
  const messageIndex = columns.findIndex((c) => c.name === 'message');
  const flexIndex = messageIndex >= 0 ? messageIndex : columns.length - 1;

  const template = [
    settings.showLineNumbers ? `${LINE_WIDTH}px` : '',
    ...columns.map((c, i) => {
      const width = settings.columnWidths[c.name] ?? DEFAULT_WIDTHS[c.name] ?? 150;
      return i === flexIndex ? `minmax(${Math.max(width, 280)}px, 1fr)` : `${width}px`;
    }),
  ]
    .filter(Boolean)
    .join(' ');

  const applyRules = useMemo(
    () => compileRules(settings.rules, tab.columns),
    [settings.rules, tab.columns],
  );

  // Astuce React : le virtualiseur ne rend que les lignes visibles (+ une marge),
  // quelle que soit la taille du fichier.
  const virtualizer = useVirtualizer({
    count: layout ? layout.count : matched,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    overscan: 25,
  });
  useEffect(() => virtualizer.measure(), [height, virtualizer]);

  const items = virtualizer.getVirtualItems();
  const getRow = useRows({
    viewId: tab.id,
    matched: layout ? 0 : matched,
    generation: tab.generation,
    dataVersion: tab.dataVersion,
    invalidFrom: tab.invalidFrom,
    start: items[0]?.index ?? 0,
    end: items[items.length - 1]?.index ?? 0,
  });

  // Vue groupée : lignes visibles de chaque groupe déplié.
  const ranges: GroupRange[] = [];
  if (layout) {
    for (const item of items) {
      const { group, index } = itemAt(layout, item.index);
      if (index < 0) continue;
      const last = ranges[ranges.length - 1];
      if (last?.group === group) last.end = index;
      else ranges.push({ group, start: index, end: index });
    }
  }
  const getGroupRow = useGroupRows({
    viewId: tab.id,
    groups: tab.groups,
    version: `${tab.generation}.${tab.dataVersion}.${tab.groupsVersion}`,
    ranges,
  });
  /** Ligne à la position `flat` (vue groupée ou non) ; `undefined` pour un en-tête. */
  const rowAt = (flat: number) => {
    if (!layout) return getRow(flat);
    const { group, index } = itemAt(layout, flat);
    return index < 0 ? undefined : getGroupRow(tab.groups[group], index);
  };

  // Suivi : on reste collé à la dernière ligne quand le fichier grandit.
  useEffect(() => {
    if (tab.follow && !grouped && matched > 0) {
      virtualizer.scrollToIndex(matched - 1, { align: 'end' });
    }
  }, [tab.follow, grouped, matched, virtualizer]);

  // Demandes de défilement (aller à une heure, afficher l'évènement…).
  useEffect(() => {
    if (!tab.scrollTo) return;
    const { position } = tab.scrollTo;
    if (!grouped) {
      virtualizer.scrollToIndex(Math.min(position, Math.max(0, matched - 1)), {
        align: 'center',
      });
      setSelectedPos(position);
      return;
    }
    // Vue groupée : on cherche le groupe de l'évènement, qu'on déplie au besoin.
    void backend.locate(tab.id, position).then((found) => {
      const current = useViews.getState().tabs.find((t) => t.id === tab.id);
      const group = found && current?.groups[found.group];
      if (!current || !group) return;
      if (!isGroupOpen(current, group)) useViews.getState().toggleGroupFold(tab.id, group);
      const after = useViews.getState().tabs.find((t) => t.id === tab.id)!;
      setPendingScroll(groupLayout(after).starts[found.group] + 1 + found.index);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule la demande déclenche
  }, [tab.scrollTo?.nonce]);

  useEffect(() => {
    if (pendingScroll === null || !layout || pendingScroll >= layout.count) return;
    virtualizer.scrollToIndex(pendingScroll, { align: 'center' });
    setSelectedPos(pendingScroll);
    setPendingScroll(null);
  }, [pendingScroll, layout, virtualizer]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el || !tab.follow) return;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - height * 2;
    if (!atBottom) setFollow(tab.id, false);
  };

  const hadSelection = tab.selected !== null;
  const choose = useCallback(
    (position: number, row: LogRow | undefined) => {
      setSelectedPos(position);
      if (!row) return;
      select(tab.id, { source: row.source, index: row.index });
      // Première sélection : on affiche le panneau Détail (sans le rouvrir ensuite si
      // l'utilisateur l'a replié).
      if (!hadSelection) useLayout.getState().reveal('detail');
    },
    [select, tab.id, hadSelection],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      select(tab.id, null);
      return;
    }
    const count = layout ? layout.count : matched;
    // Vue groupée : Entrée, → et ← déplient ou replient le groupe de la ligne courante.
    if (layout && selectedPos !== null && ['Enter', 'ArrowRight', 'ArrowLeft'].includes(e.key)) {
      const { group, index } = itemAt(layout, selectedPos);
      const open = layout.open[group];
      if (index < 0 && (e.key === 'Enter' || open !== (e.key === 'ArrowRight'))) {
        e.preventDefault();
        useViews.getState().toggleGroupFold(tab.id, tab.groups[group]);
      } else if (index >= 0 && e.key === 'ArrowLeft') {
        e.preventDefault();
        setSelectedPos(layout.starts[group]);
        virtualizer.scrollToIndex(layout.starts[group]);
      }
      return;
    }
    // ⌘↑ / ⌘↓ (Ctrl ailleurs) : début et fin, comme Début / Fin, absentes des claviers Mac.
    const key = isModKey(e) ? ({ ArrowUp: 'Home', ArrowDown: 'End' }[e.key] ?? e.key) : e.key;
    if (
      count === 0 ||
      !['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(key)
    ) {
      return;
    }
    e.preventDefault();
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 300) / height) - 1);
    const current = selectedPos ?? -1;
    const next = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      PageDown: current + page,
      PageUp: current - page,
      Home: 0,
      End: count - 1,
    }[key]!;
    const position = Math.max(0, Math.min(count - 1, next));
    virtualizer.scrollToIndex(position);
    choose(position, rowAt(position));
  };

  const now = Date.now();
  const animateFrom =
    settings.animateNewLines && !grouped && tab.newFrom !== null && now - tab.newAt < 1500
      ? tab.newFrom
      : Infinity;

  return (
    // Le conteneur ne défile pas : le bouton « Suivre » reste fixe par rapport à l'interface.
    <div className="table-wrap" style={{ '--row-height': `${height}px` } as CSSProperties}>
      <div ref={scroller} className="table" tabIndex={0} onScroll={onScroll} onKeyDown={onKeyDown}>
        <Header tab={tab} columns={columns} template={template} flexIndex={flexIndex} />
        <div className="tbody" style={{ height: virtualizer.getTotalSize() }}>
          {items.map((item) => {
            const at = layout ? itemAt(layout, item.index) : null;
            if (layout && at && at.index < 0) {
              const group = tab.groups[at.group];
              return (
                <GroupHeaderRow
                  key={item.key}
                  tab={tab}
                  group={group}
                  open={layout.open[at.group]}
                  top={item.start}
                  selected={selectedPos === item.index}
                  onSelect={() => setSelectedPos(item.index)}
                  onToggle={() => useViews.getState().toggleGroupFold(tab.id, group)}
                  onMenu={(e) => {
                    e.preventDefault();
                    setSelectedPos(item.index);
                    setGroupMenu({ x: e.clientX, y: e.clientY, group });
                  }}
                />
              );
            }
            const row = rowAt(item.index);
            const selected =
              !!row &&
              !!tab.selected &&
              tab.selected.source === row.source &&
              tab.selected.index === row.index;
            const zebraIndex = at ? at.index : item.index;
            return (
              <Row
                key={item.key}
                row={row}
                position={item.index}
                top={item.start}
                template={template}
                columns={columns}
                flexIndex={flexIndex}
                format={row ? applyRules(row) : null}
                zebra={settings.zebra && zebraIndex % 2 === 1}
                lineNumbers={settings.showLineNumbers}
                selected={selected}
                inGroup={!!at}
                isNew={item.index >= animateFrom}
                onSelect={choose}
                onMenu={(e, column) => {
                  if (!row) return;
                  e.preventDefault();
                  choose(item.index, row);
                  setMenu({ x: e.clientX, y: e.clientY, row, column });
                }}
              />
            );
          })}
        </div>
      </div>
      {matched === 0 && (
        <div className="no-results">
          {tab.stats.total === 0 ? t('table.emptyFile') : t('table.noResults')}
        </div>
      )}
      {!tab.follow && !grouped && tab.live && matched > 0 && (
        <button className="btn primary follow-fab" onClick={() => setFollow(tab.id, true)}>
          <ArrowDownToLine size={14} /> {t('table.follow')}
        </button>
      )}
      {menu && <CellMenu tab={tab} menu={menu} onClose={() => setMenu(null)} />}
      {groupMenu && (
        <GroupMenu
          tab={tab}
          group={groupMenu.group}
          anchor={{ x: groupMenu.x, y: groupMenu.y - 6 }}
          onClose={() => setGroupMenu(null)}
        />
      )}
    </div>
  );
}

interface HeaderProps {
  tab: ViewTab;
  columns: VisibleColumn[];
  template: string;
  flexIndex: number;
}

function Header({ tab, columns, template, flexIndex }: HeaderProps) {
  const showLines = useSettings((s) => s.showLineNumbers);
  const t = useT();
  const [filterColumn, setFilterColumn] = useState<{ name: string; anchor: HTMLElement } | null>(
    null,
  );
  const filtered = new Set(tab.query.filters.filter((f) => f.enabled).map((f) => f.column));

  const startResize = (e: React.PointerEvent, column: string) => {
    e.preventDefault();
    const th = (e.currentTarget as HTMLElement).parentElement!;
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width;
    const handle = e.currentTarget as HTMLElement;
    handle.classList.add('dragging');
    const move = (ev: PointerEvent) =>
      useSettings.getState().setColumnWidth(column, Math.max(50, startWidth + ev.clientX - startX));
    const up = () => {
      handle.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="thead" style={{ gridTemplateColumns: template }}>
      {showLines && (
        <div className="th" style={{ justifyContent: 'flex-end' }}>
          #
        </div>
      )}
      {columns.map((c, i) => (
        <div
          key={c.name}
          className="th"
          title={c.kind === 'custom' ? t('columns.customHint') : c.name}
        >
          <span className="title">{columnLabel(c.name, t)}</span>
          {c.kind === 'custom' && <span className="custom-mark">ƒ</span>}
          <button
            className={`icon-btn small filter-btn${filtered.has(c.name) ? ' active' : ''}`}
            title={t('columns.filterColumn')}
            onClick={(e) => setFilterColumn({ name: c.name, anchor: e.currentTarget })}
          >
            <Filter size={12} />
          </button>
          {i !== flexIndex && (
            <div className="resizer" onPointerDown={(e) => startResize(e, c.name)} />
          )}
        </div>
      ))}
      {filterColumn && (
        <FilterEditor
          tab={tab}
          anchor={filterColumn.anchor}
          column={filterColumn.name}
          onClose={() => setFilterColumn(null)}
        />
      )}
    </div>
  );
}

interface RowProps {
  row: LogRow | undefined;
  position: number;
  top: number;
  template: string;
  columns: VisibleColumn[];
  flexIndex: number;
  format: RowFormat | null;
  zebra: boolean;
  lineNumbers: boolean;
  selected: boolean;
  /** Ligne d'un groupe déplié (légère indentation). */
  inGroup?: boolean;
  isNew: boolean;
  onSelect: (position: number, row: LogRow | undefined) => void;
  onMenu: (e: React.MouseEvent, column: VisibleColumn) => void;
}

function Row(props: RowProps) {
  const { row, position, top, template, columns, flexIndex, format, zebra, lineNumbers } = props;
  const className = [
    'row',
    zebra && 'zebra',
    props.selected && 'selected',
    props.isNew && 'new',
    props.inGroup && 'in-group',
    !row && 'placeholder',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={className}
      style={{ ...styleToCss(format?.row), top, gridTemplateColumns: template }}
      onMouseDown={() => props.onSelect(position, row)}
    >
      {lineNumbers && <div className="cell line-no">{row?.line ?? ''}</div>}
      {columns.map((c, i) => (
        <div
          key={c.name}
          className="cell"
          style={styleToCss(format?.cells.get(c.index))}
          onContextMenu={(e) => props.onMenu(e, c)}
        >
          {row && <CellContent column={c} row={row} />}
          {row && i === flexIndex && row.lineCount > 1 && (
            <span className="multi">+{row.lineCount - 1}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function CellContent({ column, row }: { column: VisibleColumn; row: LogRow }) {
  const text = row.cells[column.index] ?? '';
  if (column.name === 'level' && text) {
    const tone = levelTone(text);
    return <span className={`level-badge ${tone ?? ''}`}>{text}</span>;
  }
  if (column.name === SOURCE_COLUMN) {
    return (
      <span className="source-tag" title={text}>
        <span className="dot" style={{ color: sourceColor(row.source) }} />
        <span>{text}</span>
      </span>
    );
  }
  return <Highlighted text={text} ranges={row.highlights?.[column.index]} />;
}

export function Highlighted({ text, ranges }: { text: string; ranges?: Range16[] }) {
  if (!ranges?.length) return <>{text}</>;
  return (
    <>
      {splitHighlights(text, ranges).map((s, i) =>
        s.hit ? <mark key={i}>{s.text}</mark> : s.text,
      )}
    </>
  );
}

/** Menu contextuel d'une cellule : filtrer sur la valeur, fenêtre de temps, copie. */
function CellMenu({ tab, menu, onClose }: { tab: ViewTab; menu: MenuState; onClose: () => void }) {
  const value = menu.row.cells[menu.column.index] ?? '';
  const { addFilters } = useViews.getState();
  const filter = (op: 'equals' | 'notEquals') => {
    void addFilters(tab.id, [
      { column: menu.column.name, op, value, values: [], caseSensitive: true, enabled: true },
    ]);
    onClose();
  };
  const ts = menu.row.ts;
  const short = value.length > 32 ? `${value.slice(0, 32)}…` : value;
  const t = useT();

  return (
    <Popover anchor={{ x: menu.x, y: menu.y - 6 }} onClose={onClose} width={280}>
      <h4>{columnLabel(menu.column.name, t)}</h4>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <button className="btn ghost small" onClick={() => filter('equals')}>
          <Filter size={13} /> {t('table.filterOn', { value: short })}
        </button>
        <button className="btn ghost small" onClick={() => filter('notEquals')}>
          <FilterX size={13} /> {t('table.exclude', { value: short })}
        </button>
        {ts !== null &&
          [5, 30, 120].map((seconds) => (
            <button
              key={seconds}
              className="btn ghost small"
              onClick={() => {
                void addFilters(tab.id, timeWindow(ts, seconds), TIME_GROUP).then(() =>
                  useViews.getState().revealSelected(tab.id),
                );
                onClose();
              }}
            >
              <Timer size={13} /> {t('table.windowAround', { window: durationLabel(seconds, t) })}
            </button>
          ))}
        <button
          className="btn ghost small"
          onClick={() => {
            void navigator.clipboard.writeText(value);
            onClose();
          }}
        >
          <Copy size={13} /> {t('table.copyValue')}
        </button>
        {tab.grouping?.column !== menu.column.name && (
          <button
            className="btn ghost small"
            onClick={() => {
              void useViews.getState().setGrouping(tab.id, {
                column: menu.column.name,
                order: tab.grouping?.order ?? 'count',
              });
              onClose();
            }}
          >
            <ListTree size={13} />{' '}
            {t('grouping.groupBy', { column: columnLabel(menu.column.name, t) })}
          </button>
        )}
      </div>
    </Popover>
  );
}
