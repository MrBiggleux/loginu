import {
  ChevronDown,
  ChevronRight,
  Copy,
  Filter,
  GanttChart,
  Minus,
  Plus,
  Route,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { backend } from '../../lib/backend';
import { useLocale, useT } from '../../i18n';
import { levelTone } from '../../lib/rules';
import { formatDuration } from '../../lib/spans';
import {
  buildTree,
  criticalPath,
  isError,
  logsByRow,
  operationOf,
  spanKey,
  ticks,
  traceBounds,
  visibleRows,
} from '../../lib/trace';
import type { Trace, TraceLog, TraceSpan } from '../../lib/types';
import { followId } from '../../store/actions';
import { useHelp } from '../../store/help';
import type { DockSide } from '../../store/layout';
import { useViews, type ViewTab } from '../../store/views';

/** Évènements lus au plus par trace. */
const TRACE_LIMIT = 5000;
const ZOOMS = [1, 2, 4, 8, 16, 32];
const ROW_HEIGHT = 26;

/**
 * Cascade de la trace de l'évènement sélectionné : spans imbriqués sur une ligne de temps
 * commune, logs placés à leur instant. Suit la sélection de la grille, et la sélectionne
 * à son tour quand on clique un span ou un log.
 */
export function TracePanel({ tab }: { tab: ViewTab; side: DockSide }) {
  const t = useT();
  // `undefined` : pas encore lue ; `null` : l'évènement n'a pas d'identifiant de trace.
  const [trace, setTrace] = useState<Trace | null | undefined>(undefined);
  const selected = tab.selected;

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    backend
      .trace(tab.id, selected.source, selected.index, TRACE_LIMIT)
      .then((value) => !cancelled && setTrace(value))
      .catch(() => !cancelled && setTrace(null));
    return () => {
      cancelled = true;
    };
  }, [tab.id, selected, tab.generation]);

  if (!selected) {
    return (
      <div className="panel-empty centered">
        <GanttChart size={22} />
        {t('trace.placeholder')}
      </div>
    );
  }
  if (trace === undefined) return null;
  if (trace === null) {
    return (
      <div className="panel-empty centered">
        <GanttChart size={22} />
        {t('trace.noTraceId')}
      </div>
    );
  }
  // Remonté à chaque nouvelle trace : les barres se déploient, pas à chaque mise à jour.
  return <Waterfall key={trace.traceId} tab={tab} trace={trace} />;
}

interface Hover {
  span?: TraceSpan;
  log?: TraceLog;
  x: number;
  y: number;
}

function Waterfall({ tab, trace }: { tab: ViewTab; trace: Trace }) {
  const t = useT();
  const locale = useLocale();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [showCritical, setShowCritical] = useState(true);
  const [hover, setHover] = useState<Hover | null>(null);
  const [width, setWidth] = useState(0);
  const { select, scrollToPosition } = useViews.getState();

  const roots = useMemo(() => buildTree(trace.spans), [trace.spans]);
  const rows = useMemo(() => visibleRows(roots, collapsed), [roots, collapsed]);
  const critical = useMemo(() => criticalPath(roots), [roots]);
  const { byRow, loose } = useMemo(() => logsByRow(trace, rows), [trace, rows]);
  const { start, total } = useMemo(() => traceBounds(trace), [trace]);
  const services = useMemo(
    () => [...new Set(trace.spans.map((s) => s.service).filter(Boolean))],
    [trace.spans],
  );
  const errors = trace.spans.filter(isError).length;

  // Largeur disponible, suivie par un ResizeObserver (ref fonction avec nettoyage, React 19).
  const measure = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const labelWidth = Math.round(Math.min(Math.max(width * 0.34, 180), 380));
  const timeline = Math.max(200, (width - labelWidth - 12) * zoom);
  const x = (ms: number) => ((ms - start) / total) * timeline;
  const duration = (ms: number) => formatDuration(String(ms), locale) ?? '';

  const toggle = (span: TraceSpan) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      const key = spanKey(span);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const reveal = (event: { source: number; index: number; position: number | null }) => {
    select(tab.id, { source: event.source, index: event.index });
    if (event.position !== null) scrollToPosition(tab.id, event.position);
  };
  const selectedKey = tab.selected ? `${tab.selected.source}:${tab.selected.index}` : '';
  const zoomBy = (delta: number) =>
    setZoom((z) => ZOOMS[Math.min(Math.max(ZOOMS.indexOf(z) + delta, 0), ZOOMS.length - 1)]);

  const dots = (logs: TraceLog[] | undefined) =>
    logs?.map((log) =>
      log.ts === null ? null : (
        <button
          key={spanKey(log)}
          className={`trace-log ${levelTone(log.level) ?? ''}${spanKey(log) === selectedKey ? ' selected' : ''}`}
          style={{ left: x(log.ts) }}
          aria-label={log.message}
          onMouseEnter={(e) => setHover({ log, x: e.clientX, y: e.clientY })}
          onMouseLeave={() => setHover(null)}
          onClick={() => reveal(log)}
        />
      ),
    );

  return (
    <div className="trace-panel">
      <header className="trace-header">
        <code className="trace-id" title={trace.traceId}>
          {trace.traceId}
        </code>
        <button
          className="icon-btn small"
          data-tip={t('trace.copyId')}
          onClick={() => void navigator.clipboard?.writeText(trace.traceId)}
        >
          <Copy size={12} />
        </button>
        <span className="trace-stat strong">{duration(total)}</span>
        <span className="trace-stat">{t('trace.spans', { count: trace.spans.length })}</span>
        {services.length > 0 && (
          <span className="trace-stat" title={services.join(', ')}>
            {t('trace.services', { count: services.length })}
          </span>
        )}
        {errors > 0 && (
          <span className="trace-stat error">
            <TriangleAlert size={12} />
            {t('trace.errors', { count: errors })}
          </span>
        )}
        <div className="spacer" />
        <label className="trace-toggle" data-tip={t('trace.criticalHint')}>
          <input
            type="checkbox"
            checked={showCritical}
            onChange={(e) => setShowCritical(e.target.checked)}
          />
          <Route size={12} />
          {t('trace.critical')}
        </label>
        <div className="trace-zoom">
          <button
            className="icon-btn small"
            data-tip={t('trace.zoomOut')}
            disabled={zoom === 1}
            onClick={() => zoomBy(-1)}
          >
            <Minus size={12} />
          </button>
          <button className="zoom-value" data-tip={t('trace.zoomReset')} onClick={() => setZoom(1)}>
            ×{zoom}
          </button>
          <button
            className="icon-btn small"
            data-tip={t('trace.zoomIn')}
            disabled={zoom === ZOOMS[ZOOMS.length - 1]}
            onClick={() => zoomBy(1)}
          >
            <Plus size={12} />
          </button>
        </div>
        <button
          className="btn ghost small"
          data-tip={t('trace.followHint')}
          onClick={() => void followId(tab, trace.traceId)}
        >
          <Filter size={12} />
          {t('trace.follow')}
        </button>
      </header>

      {trace.spans.length === 0 && (
        <p className="trace-note">
          {t('trace.noSpans')}{' '}
          <button className="help-link" onClick={() => useHelp.getState().show('opentelemetry')}>
            {t('trace.setup')}
          </button>
        </p>
      )}
      {trace.truncated && (
        <p className="trace-note">{t('trace.truncated', { count: TRACE_LIMIT })}</p>
      )}

      <div
        className="trace-scroll"
        ref={measure}
        onWheel={(e) => {
          // Ctrl + molette : zoom horizontal, comme dans les profileurs.
          if (!e.ctrlKey) return;
          e.preventDefault();
          zoomBy(e.deltaY < 0 ? 1 : -1);
        }}
      >
        <div
          className="trace-grid"
          style={
            {
              width: labelWidth + timeline + 12,
              '--label-width': `${labelWidth}px`,
              '--row-height': `${ROW_HEIGHT}px`,
            } as CSSProperties
          }
        >
          <div className="trace-axis">
            <div className="trace-label" />
            <div className="trace-track">
              {ticks(total, Math.max(2, Math.round(timeline / 110))).map((tick) => (
                <span key={tick} className="tick" style={{ left: x(start + tick) }}>
                  {tick === 0 ? '0' : duration(tick)}
                </span>
              ))}
            </div>
          </div>

          {loose.length > 0 && (
            <div className="trace-row logs-row">
              <div className="trace-label">
                <span className="name muted">{t('trace.logs')}</span>
              </div>
              <div className="trace-track">{dots(loose)}</div>
            </div>
          )}

          {rows.map((row, i) => {
            const { span } = row;
            const key = spanKey(span);
            const left = x(span.start);
            const barWidth = Math.max(2, (span.duration / total) * timeline);
            const labelOutside = left + barWidth + 70 < timeline;
            const onPath = showCritical && critical.has(key);
            return (
              <div
                key={key}
                className={`trace-row${key === selectedKey ? ' selected' : ''}`}
                style={{ '--i': Math.min(i, 30) } as CSSProperties}
              >
                <div className="trace-label" style={{ paddingLeft: 6 + row.depth * 14 }}>
                  {row.hasChildren ? (
                    <button
                      className="caret"
                      aria-label={row.collapsed ? t('trace.expand') : t('trace.collapse')}
                      onClick={() => toggle(span)}
                    >
                      {row.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    </button>
                  ) : (
                    <span className="caret" />
                  )}
                  <span className={`op-dot op-${operationOf(span)}`} />
                  <button
                    className={`name${isError(span) ? ' error' : ''}`}
                    title={span.name}
                    onClick={() => reveal(span)}
                  >
                    {span.name}
                  </button>
                  {services.length > 1 && <span className="service">{span.service}</span>}
                </div>
                <div className="trace-track">
                  <button
                    className={`trace-bar op-${operationOf(span)}${isError(span) ? ' error' : ''}${onPath ? ' critical' : ''}`}
                    style={{ left, width: barWidth }}
                    aria-label={`${span.name} — ${duration(span.duration)}`}
                    onMouseEnter={(e) => setHover({ span, x: e.clientX, y: e.clientY })}
                    onMouseMove={(e) => setHover({ span, x: e.clientX, y: e.clientY })}
                    onMouseLeave={() => setHover(null)}
                    onClick={() => reveal(span)}
                  />
                  {/* Durée après la barre, ou dans sa fin quand la place manque à droite. */}
                  <span
                    className={`trace-duration${labelOutside ? '' : ' inside'}`}
                    style={
                      labelOutside
                        ? { left: left + barWidth + 6 }
                        : { right: timeline - (left + barWidth) + 4 }
                    }
                  >
                    {duration(span.duration)}
                  </span>
                  {dots(byRow.get(span.spanId))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {hover && <HoverCard hover={hover} start={start} duration={duration} />}

      <footer className="trace-legend">
        {(['http', 'db', 'rpc', 'messaging', 'internal'] as const).map((op) => (
          <span key={op}>
            <span className={`op-dot op-${op}`} />
            {t(`trace.operation.${op}`)}
          </span>
        ))}
        <span>
          <span className="op-dot error" />
          {t('trace.error')}
        </span>
        <span className="hint">{t('trace.zoomHint')}</span>
      </footer>
    </div>
  );
}

/** Détail d'un span ou d'un log au survol, près du pointeur. */
function HoverCard({
  hover,
  start,
  duration,
}: {
  hover: Hover;
  start: number;
  duration: (ms: number) => string;
}) {
  const t = useT();
  const style: CSSProperties = {
    left: Math.min(hover.x + 14, window.innerWidth - 380),
    top: Math.min(hover.y + 14, window.innerHeight - 260),
  };
  if (hover.log) {
    const { log } = hover;
    return (
      <div className="trace-card" style={style}>
        <div className="card-title">
          {log.level && (
            <span className={`level-badge ${levelTone(log.level) ?? ''}`}>{log.level}</span>
          )}
          <span>{log.message}</span>
        </div>
        {log.ts !== null && (
          <div className="card-meta">{t('trace.at', { offset: duration(log.ts - start) })}</div>
        )}
      </div>
    );
  }
  const span = hover.span!;
  return (
    <div className="trace-card" style={style}>
      <div className="card-title">
        <span className={`op-dot op-${operationOf(span)}`} />
        <span>{span.name}</span>
      </div>
      <div className="card-meta">
        <strong>{duration(span.duration)}</strong>
        <span>{t('trace.at', { offset: duration(span.start - start) })}</span>
        {[span.service, span.kind, span.status].filter(Boolean).map((v) => (
          <span key={v}>{v}</span>
        ))}
      </div>
      {span.attributes.length > 0 && (
        <dl>
          {span.attributes.slice(0, 14).map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
