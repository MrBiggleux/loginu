import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  Bookmark as BookmarkIcon,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpDown,
  ArrowUpToLine,
  ClipboardCopy,
  Columns3,
  MoveLeft,
  MoveRight,
  Undo2,
  Copy,
  Filter,
  FilterX,
  GanttChart,
  ListTree,
  Eye,
  EyeOff,
  MoveHorizontal,
  RotateCcw,
  Sparkles,
  Timer,
  Ungroup,
  Waypoints,
  X,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useGroupRows, type GroupRange } from '../hooks/useGroupRows';
import { useRows } from '../hooks/useRows';
import { backend } from '../lib/backend';
import { rowHeight } from '../hooks/useTheme';
import { languageInfo, useT } from '../i18n';
import { canCorrelate, correlationMatch, toggleCorrelation } from '../lib/correlation';
import { columnLabel } from '../lib/labels';
import { sourceColor } from '../lib/presets';
import { compileRules, levelTone, styleToCss, type RowFormat } from '../lib/rules';
import { durationRatio, durationTone, formatDuration, SPAN_WIDTHS } from '../lib/spans';
import { splitHighlights } from '../lib/text';
import { durationLabel, timeWindow, TIME_GROUP } from '../lib/timeWindow';
import { groupLayout, itemAt } from '../lib/groupLayout';
import { isMarked, normalize, toggleMark } from '../lib/marks';
import { dropIndex, mergeOrder, moveColumn } from '../lib/columnOrder';
import { isModKey } from '../lib/shortcuts';
import {
  defaultSort,
  effectiveSort,
  followEdge,
  isTimeSort,
  nextSort,
  sortIndicator,
  TIME_SORT_COLUMN,
} from '../lib/sort';
import { addRowBookmark, copyMarked, followId, markedCount, showTrace } from '../store/actions';
import { analyze } from '../store/ai';
import { useAiEnabled } from '../store/assist';
import { bookmarkTooltip, type Bookmark } from '../lib/bookmarks';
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
import { displayedColumns, isColumnVisible, useSettings } from '../store/settings';
import { isGroupOpen, useViews, type ViewTab } from '../store/views';
import { BookmarkColors } from './BookmarkColors';
import { ColumnPicker } from './ColumnPicker';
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
/** Distance (px) à parcourir avant qu'un clic sur un en-tête devienne un glisser. */
const DRAG_THRESHOLD = 6;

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

  // Colonnes visibles, dans l'ordre choisi en glissant les en-têtes.
  const columns: VisibleColumn[] = useMemo(
    () => displayedColumns(tab.columns, settings),
    [tab.columns, settings],
  );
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

  // Signets de la vue, retrouvés par fichier et ligne.
  const bookmarks = useMemo(
    () => new Map(tab.bookmarks.map((b) => [`${b.path}\u0000${b.line}`, b])),
    [tab.bookmarks],
  );
  const bookmarkOf = (row: LogRow | undefined) =>
    row && bookmarks.size > 0
      ? bookmarks.get(`${tab.sources[row.source]?.path}\u0000${row.line}`)
      : undefined;
  // Signets automatiques (réglage) : les erreurs, marquées en creux dans la marge.
  const levelIndex = settings.errorBookmarks
    ? tab.columns.findIndex((c) => c.name === 'level')
    : -1;
  const isErrorMark = (row: LogRow | undefined) =>
    levelIndex >= 0 && !!row && levelTone(row.cells[levelIndex] ?? '') === 'error';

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

  // Suivi : on reste collé au bord où arrivent les lignes (la fin, ou le haut pour les
  // plus récents en haut) quand le fichier grandit.
  const edge = followEdge(tab.query.sort);
  useEffect(() => {
    if (!tab.follow || grouped || matched === 0) return;
    if (edge === 'top') scroller.current?.scrollTo({ top: 0 });
    else virtualizer.scrollToIndex(matched - 1, { align: 'end' });
  }, [tab.follow, grouped, matched, virtualizer, edge, tab.dataVersion]);

  // Lignes arrivées en tête de grille hors suivi : le défilement et la ligne courante
  // descendent d'autant, l'écran ne bouge pas sous les yeux. Astuce React :
  // `useLayoutEffect` s'exécute avant que le navigateur ne peigne, sans saut visible.
  const shifted = useRef(tab.shiftedBy);
  useLayoutEffect(() => {
    const delta = tab.shiftedBy - shifted.current;
    shifted.current = tab.shiftedBy;
    if (delta <= 0 || grouped) return;
    setSelectedPos((p) => (p === null ? p : p + delta));
    const el = scroller.current;
    if (el && !tab.follow && el.scrollTop > 0) el.scrollTop += delta * height;
  }, [tab.shiftedBy, tab.follow, grouped, height]);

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
    const atEdge =
      edge === 'top'
        ? el.scrollTop <= height * 2
        : el.scrollTop + el.clientHeight >= el.scrollHeight - height * 2;
    if (!atEdge) setFollow(tab.id, false);
  };

  const hadSelection = tab.selected !== null;
  const choose = useCallback(
    (position: number, row: LogRow | undefined) => {
      setSelectedPos(position);
      if (!row) return;
      select(tab.id, { source: row.source, index: row.index });
      // Première sélection : on affiche le panneau Détail (sans le rouvrir ensuite si
      // l'utilisateur l'a replié).
      if (!hadSelection) useLayout.getState().show('detail');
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
      if (document.querySelector('.popover, .select-popover')) return;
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
  const animate =
    settings.animateNewLines && !grouped && tab.newFrom !== null && now - tab.newAt < 1500;
  const isNew = (position: number) => animate && position >= tab.newFrom! && position < tab.newTo;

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
                isNew={isNew(item.index)}
                bookmark={bookmarkOf(row)}
                errorMark={isErrorMark(row)}
                gutterTitle={t('bookmarks.gutter')}
                onBookmark={() => row && addRowBookmark(tab, row)}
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
            {edge === 'top' ? <ArrowUpToLine size={14} /> : <ArrowDownToLine size={14} />}{' '}
            {t('table.follow')}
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
  const sort = sortIndicator(tab.query.sort);
  // Flèche de l'ordre chronologique : sur l'horodatage, à défaut sur les numéros de ligne.
  const timeShown = columns.some((c) => c.name === TIME_SORT_COLUMN);
  const sortOf = (name: string) => {
    if (!sort) return null;
    if (sort.column === TIME_SORT_COLUMN) return name === TIME_SORT_COLUMN ? sort : null;
    return sort.column === name ? sort : null;
  };
  const sortBy = (name: string) =>
    void useViews.getState().setSort(tab.id, nextSort(tab.query.sort, name));

  // Ré-agencement : glisser un en-tête (au-delà de quelques pixels ; sinon c'est un clic,
  // qui trie). Pendant le glisser, l'en-tête suit le pointeur et un trait marque le dépôt.
  const thead = useRef<HTMLDivElement>(null);
  const justDragged = useRef(false);
  const [drag, setDrag] = useState<{ name: string; dx: number; line: number } | null>(null);
  const [moved, setMoved] = useState<string | null>(null);

  const startMove = (e: React.PointerEvent<HTMLDivElement>, column: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.filter-btn, .resizer')) return;
    const head = thead.current;
    if (!head) return;
    const box = head.getBoundingClientRect();
    const others = [...head.querySelectorAll<HTMLElement>('[data-column]')]
      .filter((th) => th.dataset.column !== column)
      .map((th) => {
        const r = th.getBoundingClientRect();
        return { left: r.left, width: r.width };
      });
    if (others.length === 0) return;
    const startX = e.clientX;
    let moving = false;
    const lineAt = (to: number) => {
      const edge =
        to < others.length
          ? others[to].left
          : others[others.length - 1].left + others[others.length - 1].width;
      return edge - box.left;
    };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moving && Math.abs(dx) < DRAG_THRESHOLD) return;
      moving = true;
      document.body.classList.add('dragging-column');
      setDrag({ name: column, dx, line: lineAt(dropIndex(ev.clientX, others)) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('dragging-column');
      if (!moving) return;
      // Le clic qui suit le relâchement ne trie pas.
      justDragged.current = true;
      setDrag(null);
      const names = columns.map((c) => c.name);
      const next = moveColumn(names, column, dropIndex(ev.clientX, others));
      if (next.join('\u0000') === names.join('\u0000')) return;
      const settings = useSettings.getState();
      settings.setColumnOrder(mergeOrder(settings.columnOrder, next));
      setMoved(column);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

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
    <div ref={thead} className="thead" style={{ gridTemplateColumns: template, minWidth }}>
      {showLines && (
        <div
          className="th sortable"
          style={{ justifyContent: 'flex-end' }}
          title={t('columns.sortTimeHint')}
          onClick={() => sortBy(TIME_SORT_COLUMN)}
        >
          {!timeShown && sort?.column === TIME_SORT_COLUMN && <SortArrow sort={sort} />}#
        </div>
      )}
      {columns.map((c, i) => (
        <div
          key={c.name}
          data-column={c.name}
          className={[
            'th sortable',
            menu?.column.name === c.name && 'menu-open',
            sortOf(c.name) && 'sorted',
            drag?.name === c.name && 'dragging',
            moved === c.name && 'moved',
          ]
            .filter(Boolean)
            .join(' ')}
          style={drag?.name === c.name ? { transform: `translateX(${drag.dx}px)` } : undefined}
          title={`${c.kind === 'custom' ? t('columns.customHint') : c.name}\n${t('columns.sortHint')}\n${t('columns.moveHint')}\n${t('columns.menuHint')}`}
          onPointerDown={(e) => startMove(e, c.name)}
          onAnimationEnd={() => moved === c.name && setMoved(null)}
          aria-sort={
            sortOf(c.name) ? (sortOf(c.name)!.descending ? 'descending' : 'ascending') : undefined
          }
          onClick={(e) => {
            // Filtre et poignée de largeur ont leur propre action ; un glisser ne trie pas.
            if (justDragged.current) {
              justDragged.current = false;
              return;
            }
            if ((e.target as HTMLElement).closest('.filter-btn, .resizer')) return;
            sortBy(c.name);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ column: c, x: e.clientX, y: e.clientY, th: e.currentTarget });
          }}
        >
          <span className="title">{columnLabel(c.name, t)}</span>
          {c.kind === 'custom' && <span className="custom-mark">ƒ</span>}
          {sortOf(c.name) && <SortArrow sort={sortOf(c.name)!} />}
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
      {drag && <div className="column-drop" style={{ left: drag.line }} aria-hidden />}
      {menu && (
        <HeaderMenu
          tab={tab}
          columns={columns}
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
  /** Signet posé sur la ligne. */
  bookmark: Bookmark | undefined;
  /** Erreur, avec le réglage « Erreurs dans les signets ». */
  errorMark: boolean;
  gutterTitle: string;
  /** Clic dans la marge des numéros de ligne : pose le signet (jamais ne le retire). */
  onBookmark: () => void;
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
    props.bookmark && 'bookmarked',
    props.errorMark && 'error-mark',
    !row && 'placeholder',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={className}
      style={
        {
          ...styleToCss(format?.row),
          top,
          gridTemplateColumns: template,
          ...(props.bookmark && { '--bookmark': `var(--tg-${props.bookmark.color})` }),
        } as CSSProperties
      }
      onMouseDown={(e) => props.onSelect(e, position, row)}
    >
      {lineNumbers && (
        <div
          className="cell line-no"
          // Signet : son nom et sa note dans l'infobulle de l'application (retours à la
          // ligne gardés) ; sinon, le rappel du clic.
          title={row && !props.bookmark ? props.gutterTitle : undefined}
          data-tip={props.bookmark ? bookmarkTooltip(props.bookmark) : undefined}
          onClick={() => row && props.onBookmark()}
        >
          <BookmarkIcon size={11} className="gutter-mark" aria-hidden />
          {row?.line ?? ''}
        </div>
      )}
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

  const bookmark = tab.bookmarks.find(
    (b) => b.path === tab.sources[menu.row.source]?.path && b.line === menu.row.line,
  );

  // Groupes d'actions, séparés par un trait : filtrer, période, suivre, signet, copier.
  const groups: ReactNode[][] = [
    [
      <MenuItem
        key="filter"
        icon={<Filter size={13} />}
        label={t('table.filterOn', { value: short })}
        onClick={filter('equals')}
      />,
      <MenuItem
        key="exclude"
        icon={<FilterX size={13} />}
        label={t('table.exclude', { value: short })}
        onClick={filter('notEquals')}
      />,
    ],
    ts === null
      ? []
      : [5, 30, 120].map((seconds) => (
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
        )),
    [
      value.trim() && (
        <MenuItem
          key="follow"
          icon={<Waypoints size={13} />}
          label={t('table.followId')}
          onClick={run(() => followId(tab, value.trim()))}
        />
      ),
      hasTraceId(tab, menu.row) && (
        <MenuItem
          key="trace"
          icon={<GanttChart size={13} />}
          label={t('table.showTrace')}
          onClick={run(() => showTrace(tab, { source: menu.row.source, index: menu.row.index }))}
        />
      ),
      tab.grouping?.column !== menu.column.name && (
        <MenuItem
          key="group"
          icon={<ListTree size={13} />}
          label={t('grouping.groupBy', { column: columnLabel(menu.column.name, t) })}
          onClick={run(() =>
            useViews.getState().setGrouping(tab.id, {
              column: menu.column.name,
              order: tab.grouping?.order ?? 'count',
            }),
          )}
        />
      ),
    ].filter(Boolean),
    [
      <MenuItem
        key="bookmark"
        icon={<BookmarkIcon size={13} />}
        label={bookmark ? t('bookmarks.showHere') : t('bookmarks.addHere')}
        onClick={run(() => addRowBookmark(tab, menu.row))}
      />,
      bookmark && (
        <div key="colors" className="menu-colors">
          <BookmarkColors
            value={bookmark.color}
            onChange={(color) =>
              run(() => useViews.getState().updateBookmark(tab.id, bookmark.id, { color }))()
            }
          />
        </div>
      ),
    ].filter(Boolean),
    [
      <MenuItem
        key="copy"
        icon={<Copy size={13} />}
        label={t('table.copyValue')}
        onClick={run(() => navigator.clipboard.writeText(value))}
      />,
      <MenuItem
        key="copy-events"
        icon={<ClipboardCopy size={13} />}
        label={t('selection.copy', { count: copyCount })}
        onClick={run(() =>
          copyMarked(tab, inMarks ? tab.marked : [[menu.position, menu.position]]),
        )}
      />,
    ],
  ];

  return (
    <Popover anchor={{ x: menu.x, y: menu.y - 6 }} onClose={onClose} width={300}>
      <h4>{columnLabel(menu.column.name, t)}</h4>
      <div className="menu">
        {groups
          .filter((group) => group.length > 0)
          .map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <div className="menu-separator" />}
              {group}
            </Fragment>
          ))}
      </div>
    </Popover>
  );
}

/**
 * Menu contextuel d'un en-tête de colonne : filtrer, grouper, ajuster ou réinitialiser la
 * largeur, masquer la colonne, ou réafficher une colonne masquée.
 */
/** Flèche du sens de tri dans un en-tête. */
function SortArrow({ sort }: { sort: { descending: boolean } }) {
  const t = useT();
  return (
    <span
      className="sort-arrow"
      aria-label={sort.descending ? t('columns.sortedDesc') : t('columns.sortedAsc')}
    >
      {sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
    </span>
  );
}

function HeaderMenu({
  tab,
  columns,
  column,
  anchor,
  onFilter,
  onFit,
  onClose,
}: {
  tab: ViewTab;
  /** Colonnes affichées, dans l'ordre de la grille. */
  columns: VisibleColumn[];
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
  const [picker, setPicker] = useState(false);
  // Déplacement au clavier (menu) : même effet qu'un glisser de l'en-tête.
  const names = columns.map((c) => c.name);
  const rank = names.indexOf(column.name);
  const moveTo = (to: number) =>
    settings.setColumnOrder(mergeOrder(settings.columnOrder, moveColumn(names, column.name, to)));
  const run = (action: () => unknown) => () => {
    void action();
    onClose();
  };
  const { setSort } = useViews.getState();
  // L'horodatage trie dans l'ordre chronologique de la vue (le moteur n'a rien à calculer).
  const sortColumn = column.name;
  const current = effectiveSort(tab.query.sort);
  const isSorted = (descending: boolean) =>
    !!tab.query.sort && current.column === sortColumn && current.descending === descending;
  const byDefault = defaultSort(settings.newestFirst);
  const atDefault =
    JSON.stringify(effectiveSort(tab.query.sort)) === JSON.stringify(effectiveSort(byDefault));

  if (picker) {
    return <ColumnPicker tab={tab} anchor={anchor} onClose={onClose} />;
  }

  return (
    <Popover anchor={anchor} onClose={onClose} width={280}>
      <h4>{label}</h4>
      <div className="menu">
        <MenuItem
          icon={<ArrowUp size={13} />}
          label={sortColumn === TIME_SORT_COLUMN ? t('columns.sortOldest') : t('columns.sortAsc')}
          active={isSorted(false)}
          onClick={run(() => setSort(tab.id, { column: sortColumn, descending: false }))}
        />
        <MenuItem
          icon={<ArrowDown size={13} />}
          label={sortColumn === TIME_SORT_COLUMN ? t('columns.sortNewest') : t('columns.sortDesc')}
          active={isSorted(true)}
          onClick={run(() => setSort(tab.id, { column: sortColumn, descending: true }))}
        />
        {!atDefault && (
          <MenuItem
            icon={<ArrowUpDown size={13} />}
            label={t('columns.sortReset')}
            onClick={run(() => setSort(tab.id, byDefault))}
          />
        )}
        {tab.grouping && !isTimeSort({ column: sortColumn, descending: false }) && (
          <div className="menu-label">{t('columns.sortGroupedHint')}</div>
        )}
        <div className="menu-separator" />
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
        <MenuItem
          icon={<Columns3 size={13} />}
          label={t('columns.pick')}
          onClick={() => setPicker(true)}
        />
        {rank > 0 && (
          <MenuItem
            icon={<MoveLeft size={13} />}
            label={t('columns.moveLeft')}
            onClick={run(() => moveTo(rank - 1))}
          />
        )}
        {rank < columns.length - 1 && (
          <MenuItem
            icon={<MoveRight size={13} />}
            label={t('columns.moveRight')}
            onClick={run(() => moveTo(rank + 1))}
          />
        )}
        {settings.columnOrder.length > 0 && (
          <MenuItem
            icon={<Undo2 size={13} />}
            label={t('columns.resetOrder')}
            onClick={run(() => settings.setColumnOrder([]))}
          />
        )}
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
  const aiEnabled = useAiEnabled();
  const count = markedCount(tab);
  if (count === 0) return null;
  return (
    <div className="selection-bar" role="status">
      <span className="count">{t('selection.marked', { count })}</span>
      <button className="btn ghost small" onClick={() => void copyMarked(tab)}>
        <ClipboardCopy size={13} /> {t('selection.copy', { count })}
      </button>
      {aiEnabled && (
        <button className="btn ghost small" onClick={() => void analyze(tab, 'selection')}>
          <Sparkles size={13} /> {t('ai.selection.analyze')}
        </button>
      )}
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
