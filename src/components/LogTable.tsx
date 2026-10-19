import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDownToLine, Copy, Filter, FilterX, Timer } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useRows } from '../hooks/useRows';
import { rowHeight } from '../hooks/useTheme';
import { useT } from '../i18n';
import { columnLabel } from '../lib/labels';
import { sourceColor } from '../lib/presets';
import { compileRules, levelTone, styleToCss, type RowFormat } from '../lib/rules';
import { splitHighlights } from '../lib/text';
import { durationLabel, timeWindow, TIME_GROUP } from '../lib/timeWindow';
import { isModKey } from '../lib/shortcuts';
import { PARSER_COLUMN, SOURCE_COLUMN, type Column, type LogRow, type Range16 } from '../lib/types';
import { useLayout } from '../store/layout';
import { isColumnVisible, useSettings } from '../store/settings';
import { useViews, type ViewTab } from '../store/views';
import { FilterEditor } from './FilterBar';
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

export function LogTable({ tab }: { tab: ViewTab }) {
  const settings = useSettings();
  const t = useT();
  const { select, setFollow } = useViews.getState();
  const scroller = useRef<HTMLDivElement>(null);
  const [selectedPos, setSelectedPos] = useState<number | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const height = rowHeight(settings.fontSize, settings.density);
  const matched = tab.stats.matched;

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
    count: matched,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    overscan: 25,
  });
  useEffect(() => virtualizer.measure(), [height, virtualizer]);

  const items = virtualizer.getVirtualItems();
  const getRow = useRows({
    viewId: tab.id,
    matched,
    generation: tab.generation,
    dataVersion: tab.dataVersion,
    invalidFrom: tab.invalidFrom,
    start: items[0]?.index ?? 0,
    end: items[items.length - 1]?.index ?? 0,
  });

  // Suivi : on reste collé à la dernière ligne quand le fichier grandit.
  useEffect(() => {
    if (tab.follow && matched > 0) virtualizer.scrollToIndex(matched - 1, { align: 'end' });
  }, [tab.follow, matched, virtualizer]);

  // Demandes de défilement (aller à une heure, afficher l'évènement…).
  useEffect(() => {
    if (tab.scrollTo) {
      virtualizer.scrollToIndex(Math.min(tab.scrollTo.position, Math.max(0, matched - 1)), {
        align: 'center',
      });
      setSelectedPos(tab.scrollTo.position);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule la demande déclenche
  }, [tab.scrollTo?.nonce]);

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
    // ⌘↑ / ⌘↓ (Ctrl ailleurs) : début et fin, comme Début / Fin, absentes des claviers Mac.
    const key = isModKey(e) ? ({ ArrowUp: 'Home', ArrowDown: 'End' }[e.key] ?? e.key) : e.key;
    if (
      matched === 0 ||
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
      End: matched - 1,
    }[key]!;
    const position = Math.max(0, Math.min(matched - 1, next));
    virtualizer.scrollToIndex(position);
    choose(position, getRow(position));
  };

  const now = Date.now();
  const animateFrom =
    settings.animateNewLines && tab.newFrom !== null && now - tab.newAt < 1500
      ? tab.newFrom
      : Infinity;

  return (
    <div
      ref={scroller}
      className="table"
      tabIndex={0}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      style={{ '--row-height': `${height}px` } as CSSProperties}
    >
      <Header tab={tab} columns={columns} template={template} flexIndex={flexIndex} />
      <div className="tbody" style={{ height: virtualizer.getTotalSize() }}>
        {items.map((item) => {
          const row = getRow(item.index);
          const selected =
            !!row &&
            !!tab.selected &&
            tab.selected.source === row.source &&
            tab.selected.index === row.index;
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
              zebra={settings.zebra && item.index % 2 === 1}
              lineNumbers={settings.showLineNumbers}
              selected={selected}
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
      {matched === 0 && (
        <div className="no-results">
          {tab.stats.total === 0 ? t('table.emptyFile') : t('table.noResults')}
        </div>
      )}
      {!tab.follow && tab.live && matched > 0 && (
        <button className="btn primary follow-fab" onClick={() => setFollow(tab.id, true)}>
          <ArrowDownToLine size={14} /> {t('table.follow')}
        </button>
      )}
      {menu && <CellMenu tab={tab} menu={menu} onClose={() => setMenu(null)} />}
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
      </div>
    </Popover>
  );
}
