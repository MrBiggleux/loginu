import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDownToLine,
  ClipboardCopy,
  Copy,
  Filter,
  FilterX,
  GanttChart,
  ListTree,
  Eye,
  EyeOff,
  MoveHorizontal,
  RotateCcw,
  Timer,
  Ungroup,
  Waypoints,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useGroupRows, type GroupRange } from '../hooks/useGroupRows';
import { useRows } from '../hooks/useRows';
import { backend } from '../lib/backend';
import { rowHeight } from '../hooks/useTheme';
import { languageInfo, useT } from '../i18n';
import { canCorrelate, correlationMatch, toggleCorrelation } from '../lib/correlation';
import { columnLabel } from '../lib/labels';
import { sourceColor } from '../lib/presets';
import { compileRules, levelTone, styleToCss, type RowFormat } from '../lib/rules';
import {
  durationRatio,
  durationTone,
  formatDuration,
  SPAN_COLUMNS,
  SPAN_WIDTHS,
} from '../lib/spans';
import { splitHighlights } from '../lib/text';
import { durationLabel, timeWindow, TIME_GROUP } from '../lib/timeWindow';
import { groupLayout, itemAt } from '../lib/groupLayout';
import { isMarked, normalize, toggleMark } from '../lib/marks';
import { isModKey } from '../lib/shortcuts';
import { copyMarked, followId, markedCount, showTrace } from '../store/actions';
import {
  CORRELATION_COLUMN,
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
import { MenuItem } from './ui';
import { GroupHeaderRow, GroupMenu } from './GroupRow';
import { Popover } from './Popover';

const DEFAULT_WIDTHS: Record<string, number> = {
  [SOURCE_COLUMN]: 170,
  [PARSER_COLUMN]: 150,
  [CORRELATION_COLUMN]: 130,
  timestamp: 215,
  level: 112,
  thread: 110,
  logger: 200,
  ...SPAN_WIDTHS,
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
  position: number;
  column: VisibleColumn;
}

export function LogTable({ tab }: { tab: ViewTab }) {
  const settings = useSettings();
  const t = useT();
  const { select, setFollow, setMarks } = useViews.getState();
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

  const columns: VisibleColumn[] = useMemo(() => {
    const visible = tab.columns
      .map((c, index) => ({ ...c, index }))
      .filter((c) => isColumnVisible(settings, c.name, c.kind));
    // Colonnes d'un span (durée, statut…) juste avant le message, plutôt qu'après les
    // autres propriétés.
    const span = visible.filter((c) => SPAN_COLUMNS.includes(c.name));
    const message = visible.findIndex((c) => c.name === 'message');
    if (!span.length || message < 0) return visible;
    const rest = visible.filter((c) => !SPAN_COLUMNS.includes(c.name));
    const at = rest.findIndex((c) => c.name === 'message');
    return [...rest.slice(0, at), ...span, ...rest.slice(at)];
  }, [tab.columns, settings]);
  const locale = languageInfo(settings.language).locale;
  // La colonne « message » (ou la dernière) prend la place restante.
  const messageIndex = columns.findIndex((c) => c.name === 'message');
  const flexIndex = messageIndex >= 0 ? messageIndex : columns.length - 1;

  const widths = columns.map((c, i) => {
    const width = settings.columnWidths[c.name] ?? DEFAULT_WIDTHS[c.name] ?? 150;
    return i === flexIndex ? Math.max(width, 280) : width;
  });
  const template = [
    settings.showLineNumbers ? `${LINE_WIDTH}px` : '',
    ...widths.map((width, i) => (i === flexIndex ? `minmax(${width}px, 1fr)` : `${width}px`)),
  ]
    .filter(Boolean)
    .join(' ');
  // Largeur minimale des colonnes : l'en-tête et les lignes (fond alterné, sélection) la
  // couvrent entière quand la grille est plus étroite (panneaux latéraux ouverts).
  const minWidth = widths.reduce((sum, w) => sum + w, settings.showLineNumbers ? LINE_WIDTH : 0);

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
  useEffect(() => {
    virtualizer.measure();
  }, [height, virtualizer]);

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

  /**
   * Clic sur une ligne. Maj : sélectionne la plage depuis l'ancre (avec ⌘ / Ctrl, l'ajoute
   * à la sélection) ; ⌘ / Ctrl : ajoute ou retire la ligne ; sinon, efface la sélection.
   * Le clic droit ne la modifie pas, pour pouvoir copier les lignes sélectionnées.
   */
  const pick = (e: React.MouseEvent, position: number, row: LogRow | undefined) => {
    if (e.button === 0) {
      const mod = isModKey(e);
      if (e.shiftKey || mod) {
        // Pas de sélection de texte, mais la grille garde le focus clavier.
        e.preventDefault();
        scroller.current?.focus();
      }
      if (e.shiftKey) {
        const anchor = tab.markAnchor ?? selectedPos ?? position;
        const range: [number, number] = [Math.min(anchor, position), Math.max(anchor, position)];
        setMarks(tab.id, mod ? normalize([...tab.marked, range]) : [range], anchor);
      } else if (mod) {
        const base: [number, number][] =
          tab.marked.length === 0 && selectedPos !== null && selectedPos !== position
            ? [[selectedPos, selectedPos]]
            : tab.marked;
        setMarks(tab.id, toggleMark(base, position), position);
      } else if (tab.marked.length > 0 || tab.markAnchor !== null) {
        setMarks(tab.id, [], null);
      }
    }
    choose(position, row);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const count = layout ? layout.count : matched;
    if (e.key === 'Escape') {
      // Échap ferme d'abord un menu ouvert (géré par le menu lui-même).
      if (document.querySelector('.popover')) return;
      // `preventDefault` : Échap a servi (le mode focus n'est pas quitté du même coup).
      if (tab.marked.length > 0) {
        e.preventDefault();
        setMarks(tab.id, [], null);
      } else if (tab.selected) {
        e.preventDefault();
        select(tab.id, null);
      }
      return;
    }
    if (isModKey(e) && !e.shiftKey && e.key.toLowerCase() === 'a' && count > 0) {
      e.preventDefault();
      setMarks(tab.id, [[0, count - 1]], 0);
      return;
    }
    // ⌘C / Ctrl+C : les lignes sélectionnées, ou la ligne courante (sauf texte sélectionné).
    if (isModKey(e) && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
      const ranges: [number, number][] =
        tab.marked.length > 0
          ? tab.marked
          : selectedPos !== null
            ? [[selectedPos, selectedPos]]
            : [];
      if (ranges.length > 0) {
        e.preventDefault();
        void copyMarked(tab, ranges);
      }
      return;
    }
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
    // Maj + flèches : étend la sélection depuis l'ancre.
    if (e.shiftKey) {
      const anchor = tab.markAnchor ?? selectedPos ?? position;
      setMarks(tab.id, [[Math.min(anchor, position), Math.max(anchor, position)]], anchor);
    } else if (tab.marked.length > 0 || tab.markAnchor !== null) {
      setMarks(tab.id, [], null);
    }
    virtualizer.scrollToIndex(position);
    choose(position, rowAt(position));
  };

  /** Largeur ajustée aux valeurs des lignes affichées (et au titre de la colonne). */
  const fitColumn = (column: VisibleColumn) => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return;
    const cell = scroller.current?.querySelector('.tbody .row .cell:not(.line-no)');
    context.font = cell ? getComputedStyle(cell).font : `${settings.fontSize}px monospace`;
    const header = context.measureText(columnLabel(column.name, t)).width + 48;
    const widest = items.reduce((max, item) => {
      const text = rowAt(item.index)?.cells[column.index]?.split('\n')[0] ?? '';
      return text ? Math.max(max, context.measureText(text.slice(0, 400)).width + 28) : max;
    }, header);
    useSettings.getState().setColumnWidth(column.name, Math.min(900, Math.max(60, widest)));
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
        <Header
          tab={tab}
          columns={columns}
          template={template}
          minWidth={minWidth}
          flexIndex={flexIndex}
          onFit={fitColumn}
        />
        <div className="tbody" style={{ height: virtualizer.getTotalSize(), minWidth }}>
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
                locale={locale}
                selected={selected}
                marked={tab.marked.length > 0 && isMarked(tab.marked, item.index)}
                inGroup={!!at}
                isNew={item.index >= animateFrom}
                onSelect={pick}
                onMenu={(e, column) => {
                  if (!row) return;
                  e.preventDefault();
                  choose(item.index, row);
                  setMenu({ x: e.clientX, y: e.clientY, row, position: item.index, column });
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
      <div className="table-floats">
        <SelectionBar tab={tab} />
        {!tab.follow && !grouped && tab.live && matched > 0 && (
          <button className="btn primary follow-fab" onClick={() => setFollow(tab.id, true)}>
            <ArrowDownToLine size={14} /> {t('table.follow')}
          </button>
        )}
      </div>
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
  minWidth: number;
  flexIndex: number;
  /** Ajuste la largeur de la colonne aux valeurs affichées. */
  onFit: (column: VisibleColumn) => void;
}

function Header({ tab, columns, template, minWidth, flexIndex, onFit }: HeaderProps) {
  const showLines = useSettings((s) => s.showLineNumbers);
  const t = useT();
  const [filterColumn, setFilterColumn] = useState<{ name: string; anchor: HTMLElement } | null>(
    null,
  );
  const [menu, setMenu] = useState<{
    column: VisibleColumn;
    x: number;
    y: number;
    th: HTMLElement;
  } | null>(null);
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
    <div className="thead" style={{ gridTemplateColumns: template, minWidth }}>
      {showLines && (
        <div className="th" style={{ justifyContent: 'flex-end' }}>
          #
        </div>
      )}
      {columns.map((c, i) => (
        <div
          key={c.name}
          className={`th${menu?.column.name === c.name ? ' menu-open' : ''}`}
          title={`${c.kind === 'custom' ? t('columns.customHint') : c.name}\n${t('columns.menuHint')}`}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ column: c, x: e.clientX, y: e.clientY, th: e.currentTarget });
          }}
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
            <div
              className="resizer"
              title={t('columns.resizeHint')}
              onPointerDown={(e) => startResize(e, c.name)}
              onDoubleClick={() => onFit(c)}
            />
          )}
        </div>
      ))}
      {menu && (
        <HeaderMenu
          tab={tab}
          column={menu.column}
          anchor={{ x: menu.x, y: menu.y + 4 }}
          onFilter={() => setFilterColumn({ name: menu.column.name, anchor: menu.th })}
          onFit={() => onFit(menu.column)}
          onClose={() => setMenu(null)}
        />
      )}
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
  locale: string;
  selected: boolean;
  /** Ligne de la sélection multiple (Maj / Ctrl + clic). */
  marked: boolean;
  /** Ligne d'un groupe déplié (légère indentation). */
  inGroup?: boolean;
  isNew: boolean;
  onSelect: (e: React.MouseEvent, position: number, row: LogRow | undefined) => void;
  onMenu: (e: React.MouseEvent, column: VisibleColumn) => void;
}

function Row(props: RowProps) {
  const { row, position, top, template, columns, flexIndex, format, zebra, lineNumbers } = props;
  const className = [
    'row',
    zebra && 'zebra',
    props.selected && 'selected',
    props.marked && 'marked',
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
      onMouseDown={(e) => props.onSelect(e, position, row)}
    >
      {lineNumbers && <div className="cell line-no">{row?.line ?? ''}</div>}
      {columns.map((c, i) => (
        <div
          key={c.name}
          className="cell"
          style={styleToCss(format?.cells.get(c.index))}
          onContextMenu={(e) => props.onMenu(e, c)}
        >
          {row && <CellContent column={c} row={row} locale={props.locale} />}
          {row && i === flexIndex && row.lineCount > 1 && (
            <span className="multi">+{row.lineCount - 1}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function CellContent({
  column,
  row,
  locale,
}: {
  column: VisibleColumn;
  row: LogRow;
  locale: string;
}) {
  const text = row.cells[column.index] ?? '';
  if (column.name === 'duration') {
    const label = formatDuration(text, locale);
    if (label) {
      const ms = Number(text);
      return (
        <span className={`duration ${durationTone(ms)}`} title={`${text} ms`}>
          <span className="duration-bar" style={{ width: `${durationRatio(ms) * 100}%` }} />
          <span className="duration-text">{label}</span>
        </span>
      );
    }
  }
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

/** La ligne porte-t-elle un identifiant de trace (colonne `traceId` ou de corrélation) ? */
function hasTraceId(tab: ViewTab, row: LogRow) {
  return tab.columns.some(
    (c, i) =>
      (c.name === CORRELATION_COLUMN || c.name.toLowerCase() === 'traceid') && !!row.cells[i],
  );
}

/** Menu contextuel d'une cellule : filtrer sur la valeur, fenêtre de temps, copie. */
function CellMenu({ tab, menu, onClose }: { tab: ViewTab; menu: MenuState; onClose: () => void }) {
  const value = menu.row.cells[menu.column.index] ?? '';
  const { addFilters } = useViews.getState();
  const t = useT();
  const run = (action: () => unknown) => () => {
    void action();
    onClose();
  };
  const filter = (op: 'equals' | 'notEquals') =>
    run(() =>
      addFilters(tab.id, [
        { column: menu.column.name, op, value, values: [], caseSensitive: true, enabled: true },
      ]),
    );
  const ts = menu.row.ts;
  // Une ligne : le libellé est tronqué par « … » (texte complet en infobulle).
  const short = value.split('\n')[0];
  // Clic droit dans la sélection : on copie toutes les lignes sélectionnées.
  const inMarks = isMarked(tab.marked, menu.position);
  const copyCount = inMarks ? markedCount(tab) : 1;

  return (
    <Popover anchor={{ x: menu.x, y: menu.y - 6 }} onClose={onClose} width={300}>
      <h4>{columnLabel(menu.column.name, t)}</h4>
      <div className="menu">
        <MenuItem
          icon={<Filter size={13} />}
          label={t('table.filterOn', { value: short })}
          onClick={filter('equals')}
        />
        <MenuItem
          icon={<FilterX size={13} />}
          label={t('table.exclude', { value: short })}
          onClick={filter('notEquals')}
        />
        {ts !== null &&
          [5, 30, 120].map((seconds) => (
            <MenuItem
              key={seconds}
              icon={<Timer size={13} />}
              label={t('table.windowAround', { window: durationLabel(seconds, t) })}
              onClick={run(() =>
                addFilters(tab.id, timeWindow(ts, seconds), TIME_GROUP).then(() =>
                  useViews.getState().revealSelected(tab.id),
                ),
              )}
            />
          ))}
        {value.trim() && (
          <MenuItem
            icon={<Waypoints size={13} />}
            label={t('table.followId')}
            onClick={run(() => followId(tab, value.trim()))}
          />
        )}
        {hasTraceId(tab, menu.row) && (
          <MenuItem
            icon={<GanttChart size={13} />}
            label={t('table.showTrace')}
            onClick={run(() => showTrace(tab, { source: menu.row.source, index: menu.row.index }))}
          />
        )}
        <MenuItem
          icon={<Copy size={13} />}
          label={t('table.copyValue')}
          onClick={run(() => navigator.clipboard.writeText(value))}
        />
        <MenuItem
          icon={<ClipboardCopy size={13} />}
          label={t('selection.copy', { count: copyCount })}
          onClick={run(() =>
            copyMarked(tab, inMarks ? tab.marked : [[menu.position, menu.position]]),
          )}
        />
        {tab.grouping?.column !== menu.column.name && (
          <MenuItem
            icon={<ListTree size={13} />}
            label={t('grouping.groupBy', { column: columnLabel(menu.column.name, t) })}
            onClick={run(() =>
              useViews.getState().setGrouping(tab.id, {
                column: menu.column.name,
                order: tab.grouping?.order ?? 'count',
              }),
            )}
          />
        )}
      </div>
    </Popover>
  );
}

/**
 * Menu contextuel d'un en-tête de colonne : filtrer, grouper, ajuster ou réinitialiser la
 * largeur, masquer la colonne, ou réafficher une colonne masquée.
 */
function HeaderMenu({
  tab,
  column,
  anchor,
  onFilter,
  onFit,
  onClose,
}: {
  tab: ViewTab;
  column: VisibleColumn;
  anchor: { x: number; y: number };
  onFilter: () => void;
  onFit: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const settings = useSettings();
  const { setGrouping } = useViews.getState();
  const label = columnLabel(column.name, t);
  const grouped = tab.grouping?.column === column.name;
  const hidden = tab.columns.filter((c) => !isColumnVisible(settings, c.name, c.kind));
  const run = (action: () => unknown) => () => {
    void action();
    onClose();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={280}>
      <h4>{label}</h4>
      <div className="menu">
        <MenuItem
          icon={<Filter size={13} />}
          label={t('columns.filterColumnMenu')}
          onClick={() => {
            onClose();
            onFilter();
          }}
        />
        {grouped ? (
          <MenuItem
            icon={<Ungroup size={13} />}
            label={t('grouping.stop')}
            onClick={run(() => setGrouping(tab.id, null))}
          />
        ) : (
          <MenuItem
            icon={<ListTree size={13} />}
            label={t('grouping.groupBy', { column: label })}
            onClick={run(() =>
              setGrouping(tab.id, {
                column: column.name,
                order: tab.grouping?.order ?? 'count',
              }),
            )}
          />
        )}
        <div className="menu-separator" />
        <MenuItem
          icon={<MoveHorizontal size={13} />}
          label={t('columns.fit')}
          onClick={run(onFit)}
        />
        {settings.columnWidths[column.name] !== undefined && (
          <MenuItem
            icon={<RotateCcw size={13} />}
            label={t('columns.resetWidth')}
            onClick={run(() => settings.resetColumnWidth(column.name))}
          />
        )}
        <MenuItem
          icon={<EyeOff size={13} />}
          label={t('columns.hide')}
          onClick={run(() => settings.setColumnVisible(column.name, false))}
        />
        {canCorrelate(column.name) && (
          <MenuItem
            icon={<Waypoints size={13} />}
            label={
              correlationMatch(column.name, settings.correlationColumns)
                ? t('columns.stopCorrelation')
                : t('columns.useAsCorrelation')
            }
            onClick={run(() =>
              settings.set({
                correlationColumns: toggleCorrelation(column.name, settings.correlationColumns),
              }),
            )}
          />
        )}
        {hidden.length > 0 && (
          <>
            <div className="menu-separator" />
            <div className="menu-label">{t('columns.hidden')}</div>
            <div className="menu hidden-columns">
              {hidden.map((c) => (
                <MenuItem
                  key={c.name}
                  icon={<Eye size={13} />}
                  label={t('columns.show', { column: columnLabel(c.name, t) })}
                  onClick={run(() => settings.setColumnVisible(c.name, true))}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </Popover>
  );
}

/** Nombre de lignes sélectionnées, avec Copier et Effacer (en bas de la grille). */
function SelectionBar({ tab }: { tab: ViewTab }) {
  const t = useT();
  const count = markedCount(tab);
  if (count === 0) return null;
  return (
    <div className="selection-bar" role="status">
      <span className="count">{t('selection.marked', { count })}</span>
      <button className="btn ghost small" onClick={() => void copyMarked(tab)}>
        <ClipboardCopy size={13} /> {t('selection.copy', { count })}
      </button>
      <button
        className="icon-btn small"
        title={t('selection.clear')}
        onClick={() => useViews.getState().setMarks(tab.id, [], null)}
      >
        <X size={13} />
      </button>
    </div>
  );
}
