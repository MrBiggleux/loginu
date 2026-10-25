import {
  Braces,
  Database,
  Copy,
  Play,
  Crosshair,
  EyeOff,
  GanttChart,
  MousePointerClick,
  Timer,
  Waypoints,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { backend } from '../../lib/backend';
import { useLocale, useT } from '../../i18n';
import { columnLabel } from '../../lib/labels';
import { sourceColor } from '../../lib/presets';
import { levelTone } from '../../lib/rules';
import { formatSql, sqlOf, tokenizeSql, type SqlMatch } from '../../lib/sql';
import { eventParameters, inlineParameters, prefillParameters } from '../../lib/sqlParams';
import { durationLabel, timeWindow, TIME_GROUP } from '../../lib/timeWindow';
import { formatCount, formatOffset } from '../../lib/text';
import { CORRELATION_COLUMN, SOURCE_COLUMN, type EntryDetail, type Related } from '../../lib/types';
import { followId, showTrace } from '../../store/actions';
import { horizontal, type Zone } from '../../lib/docking';
import { DEFAULT_DETAIL_SPLIT, useLayout, type DetailLayout } from '../../store/layout';
import { useSettings } from '../../store/settings';
import { useSql, useSqlConnections } from '../../store/sql';
import { useViews, type ViewTab } from '../../store/views';
import { SyntaxText } from '../SyntaxText';
import { EventExplanation, ExplainButton } from '../ai/EventExplanation';

const WINDOWS = [5, 30, 120];
/** Largeur minimale (px) pour afficher les propriétés à côté du message. */
const BESIDE_MIN_WIDTH = 640;

/**
 * Détail de l'évènement sélectionné : texte complet, toutes les colonnes, fenêtres de temps.
 * Dans un panneau en largeur (zone du bas), les propriétés sont à côté du message ; en
 * hauteur ou étroit (zone latérale, groupe côte à côte), au-dessus.
 */
export function DetailPanel({ tab, side }: { tab: ViewTab; side: Zone }) {
  const t = useT();
  if (!tab.selected) {
    return (
      <div className="panel-empty centered">
        <MousePointerClick size={22} />
        {t('detail.placeholder')}
      </div>
    );
  }
  return (
    <Detail
      tab={tab}
      source={tab.selected.source}
      index={tab.selected.index}
      initialLayout={horizontal(side) ? 'beside' : 'stacked'}
    />
  );
}

/**
 * Disposition selon la place réellement disponible, suivie par un `ResizeObserver`.
 * Astuce React 19 : une ref fonction peut renvoyer son nettoyage, comme un effet.
 */
function useDetailLayout(initial: DetailLayout) {
  const [layout, setLayout] = useState(initial);
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setLayout(width >= BESIDE_MIN_WIDTH && width >= height * 1.6 ? 'beside' : 'stacked');
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [layout, ref] as const;
}

function Detail({
  tab,
  source: sourceIndex,
  index,
  initialLayout,
}: {
  tab: ViewTab;
  source: number;
  index: number;
  initialLayout: DetailLayout;
}) {
  const [detail, setDetail] = useState<EntryDetail | null>(null);
  const [layout, ref] = useDetailLayout(initialLayout);
  const split = useLayout((s) => s.detailSplit[layout]);
  const { select, addFilters, scrollToPosition, revealSelected } = useViews.getState();
  const t = useT();
  const locale = useLocale();

  useEffect(() => {
    let cancelled = false;
    backend
      .getEntry(tab.id, sourceIndex, index)
      .then((d) => !cancelled && setDetail(d))
      .catch(() => !cancelled && setDetail(null));
    return () => {
      cancelled = true;
    };
  }, [tab.id, sourceIndex, index, tab.generation, tab.dataVersion]);

  if (!detail) return <section className="detail" ref={ref} />;

  const source = tab.sources[detail.source];
  const levelIndex = tab.columns.findIndex((c) => c.name === 'level');
  const level = levelIndex >= 0 ? detail.fields[levelIndex] : '';
  const fields = tab.columns
    .map((c, i) => ({ name: c.name, value: detail.fields[i] ?? '' }))
    .filter((f) => f.value.trim() && f.name !== SOURCE_COLUMN);
  const sql = sqlOf(fields);

  return (
    <section className="detail" ref={ref}>
      <div className="detail-head">
        {tab.sources.length > 1 && (
          <span className="dot" style={{ color: sourceColor(detail.source) }} />
        )}
        {level && <span className={`level-badge ${levelTone(level) ?? ''}`}>{level}</span>}
        <span className="title">{source?.name}</span>
        <span className="meta">
          {t('detail.line', { line: detail.line })}
          {detail.lineCount > 1 && ` (+${detail.lineCount - 1})`}
          {detail.ts !== null && ` · ${new Date(detail.ts).toLocaleString(locale)}`}
        </span>
        <div className="spacer" />
        <ExplainButton tab={tab} detail={detail} />
        {detail.ts !== null &&
          WINDOWS.map((s) => (
            <button
              key={s}
              className="btn small"
              title={t('detail.windowHint')}
              onClick={() =>
                addFilters(tab.id, timeWindow(detail.ts!, s), TIME_GROUP).then(() =>
                  revealSelected(tab.id),
                )
              }
            >
              <Timer size={13} /> ±{durationLabel(s, t)}
            </button>
          ))}
        {detail.position !== null && (
          <button
            className="icon-btn"
            title={t('detail.reveal')}
            onClick={() => scrollToPosition(tab.id, detail.position!)}
          >
            <Crosshair size={15} />
          </button>
        )}
        <button
          className="icon-btn"
          title={t('detail.copy')}
          onClick={() => navigator.clipboard.writeText(detail.raw)}
        >
          <Copy size={15} />
        </button>
        <button
          className="icon-btn"
          title={t('detail.deselect')}
          onClick={() => select(tab.id, null)}
        >
          <X size={15} />
        </button>
      </div>
      <div
        className={`detail-body ${layout}`}
        style={{ '--fields': `${split}fr`, '--main': `${1 - split}fr` } as CSSProperties}
      >
        <div className="detail-fields">
          {fields.map((f) => (
            <div key={f.name} className="detail-field">
              <span className="key" title={f.name}>
                {columnLabel(f.name, t)}
              </span>
              <span className="value">
                <SyntaxText text={f.value} />
              </span>
            </div>
          ))}
        </div>
        <SplitHandle layout={layout} split={split} />
        <div className="detail-main">
          {sql ? (
            <>
              <SqlBlock match={sql} fields={fields} raw={detail.raw} />
              {/* Requête SQL : l'évènement brut (JSON) est replié, la requête suffit. */}
              <details className="detail-raw-toggle">
                <summary>{t('detail.raw')}</summary>
                <pre className="detail-raw">
                  <SyntaxText text={detail.raw} ranges={detail.highlights} />
                </pre>
              </details>
            </>
          ) : (
            <pre className="detail-raw">
              <SyntaxText text={detail.raw} ranges={detail.highlights} />
            </pre>
          )}
          <EventExplanation tab={tab} detail={detail} />
          <RelatedEvents tab={tab} detail={detail} />
        </div>
      </div>
    </section>
  );
}

/** Pas du clavier (flèches) sur le séparateur, en part du panneau. */
const SPLIT_STEP = 0.05;

/**
 * Séparateur entre les propriétés et le message : vertical quand ils sont côte à côte,
 * horizontal quand ils sont empilés. Glisser, flèches du clavier, double-clic pour revenir
 * à la taille par défaut. La part est mémorisée pour chaque disposition.
 */
function SplitHandle({ layout, split }: { layout: DetailLayout; split: number }) {
  const setSplit = useLayout((s) => s.setDetailSplit);
  const t = useT();
  const stacked = layout === 'stacked';

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const body = handle.parentElement!.getBoundingClientRect();
    handle.classList.add('dragging');
    document.body.classList.add(stacked ? 'resizing-row' : 'resizing-col');

    const move = (ev: PointerEvent) =>
      setSplit(
        layout,
        stacked ? (ev.clientY - body.top) / body.height : (ev.clientX - body.left) / body.width,
      );
    const up = () => {
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing-row', 'resizing-col');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys = stacked ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    const direction = keys.indexOf(e.key);
    if (direction < 0) return;
    e.preventDefault();
    setSplit(layout, split + (direction === 0 ? -SPLIT_STEP : SPLIT_STEP));
  };

  return (
    <div
      className="detail-split"
      role="separator"
      aria-orientation={stacked ? 'horizontal' : 'vertical'}
      aria-valuenow={Math.round(split * 100)}
      aria-label={t('detail.split')}
      title={t('detail.split')}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => setSplit(layout, DEFAULT_DETAIL_SPLIT[layout])}
    />
  );
}

/** Nombre d'évènements liés affichés (le moteur compte tous les autres). */
const RELATED_LIMIT = 100;

/**
 * Évènements de toutes les sources portant le même identifiant de corrélation, avec leur
 * décalage par rapport à l'évènement affiché.
 */
function RelatedEvents({ tab, detail }: { tab: ViewTab; detail: EntryDetail }) {
  const [related, setRelated] = useState<Related | null>(null);
  const { select, scrollToPosition } = useViews.getState();
  const t = useT();
  const locale = useLocale();
  const hasColumn = tab.columns.some((c) => c.name === CORRELATION_COLUMN);

  useEffect(() => {
    if (!hasColumn) return;
    let cancelled = false;
    backend
      .related(tab.id, detail.source, detail.index, RELATED_LIMIT)
      .then((r) => !cancelled && setRelated(r))
      .catch(() => !cancelled && setRelated(null));
    return () => {
      cancelled = true;
    };
  }, [tab.id, detail.source, detail.index, hasColumn, tab.generation]);

  if (!hasColumn || !related) return null;
  const multi = tab.sources.length > 1;

  return (
    <section className="related">
      <header>
        <Waypoints size={13} />
        <span className="title">{t('detail.related')}</span>
        <code className="value" title={related.value}>
          {related.value}
        </code>
        <span className="count">{t('detail.relatedCount', { count: related.total })}</span>
        <div className="spacer" />
        <button
          className="btn ghost small"
          data-tip={t('detail.relatedTraceHint')}
          onClick={() => showTrace(tab, { source: detail.source, index: detail.index })}
        >
          <GanttChart size={12} />
          {t('detail.relatedTrace')}
        </button>
        <button className="btn ghost small" onClick={() => void followId(tab, related.value)}>
          {t('detail.relatedFollow')}
        </button>
      </header>
      <ul>
        {related.events.map((ev) => {
          const self = ev.source === detail.source && ev.index === detail.index;
          const hidden = ev.position === null;
          const offset =
            ev.ts !== null && detail.ts !== null ? formatOffset(ev.ts - detail.ts, locale) : '';
          return (
            <li key={`${ev.source}:${ev.index}`}>
              <button
                className={`related-item${self ? ' self' : ''}${hidden ? ' hidden' : ''}`}
                title={hidden ? t('detail.relatedHidden') : undefined}
                disabled={self}
                onClick={() => {
                  select(tab.id, { source: ev.source, index: ev.index });
                  if (ev.position !== null) scrollToPosition(tab.id, ev.position);
                }}
              >
                <span className="offset">{self ? t('detail.relatedSelf') : offset}</span>
                {multi && (
                  <span
                    className="dot"
                    style={{ color: sourceColor(ev.source) }}
                    title={tab.sources[ev.source]?.name}
                  />
                )}
                {ev.level && (
                  <span className={`level-badge ${levelTone(ev.level) ?? ''}`}>{ev.level}</span>
                )}
                <span className="message">{ev.message}</span>
                {hidden && <EyeOff size={12} className="hidden-icon" />}
              </button>
            </li>
          );
        })}
      </ul>
      {related.total > related.events.length && (
        <p className="more">
          {t('detail.relatedMore', { count: formatCount(related.total - related.events.length) })}
        </p>
      )}
    </section>
  );
}

/**
 * Requête SQL mise en forme (une clause par ligne) et colorée : copie, copie avec les valeurs
 * des paramètres (lues dans l'évènement), exécution sur une base (application de bureau).
 */
function SqlBlock({
  match,
  fields,
  raw,
}: {
  match: SqlMatch;
  fields: { name: string; value: string }[];
  raw: string;
}) {
  const t = useT();
  const formatted = useMemo(() => formatSql(match.sql), [match.sql]);
  const tokens = useMemo(() => tokenizeSql(formatted), [formatted]);
  const parameters = useMemo(
    () => prefillParameters(formatted, eventParameters(fields, [match.prefix, match.sql, raw])),
    [formatted, fields, match, raw],
  );
  // Dialecte de la dernière connexion utilisée (de Loginu ou de Datanuki).
  const connections = useSqlConnections();
  const lastId = useSettings((s) => s.sqlConnectionId);
  const provider = connections.find((c) => c.id === lastId)?.provider;
  const canRun = backend.kind !== 'server';
  return (
    <figure className="sql-block">
      <figcaption>
        <Database size={12} />
        SQL
        {match.prefix && (
          <span className="sql-prefix" title={match.prefix}>
            {match.prefix}
          </span>
        )}
        <div className="spacer" />
        <button
          className="icon-btn small"
          title={t('detail.copySql')}
          onClick={() => navigator.clipboard.writeText(formatted)}
        >
          <Copy size={13} />
        </button>
        {parameters.some((p) => p.value !== '') && (
          <button
            className="icon-btn small"
            title={t('sql.copyWithValues')}
            onClick={() =>
              navigator.clipboard.writeText(inlineParameters(formatted, parameters, provider))
            }
          >
            <Braces size={13} />
          </button>
        )}
        {canRun && (
          <button
            className="btn ghost small"
            title={t('sql.plan.estimatedHint')}
            onClick={() => useSql.getState().open({ sql: formatted, parameters, explain: true })}
          >
            <GanttChart size={12} /> {t('sql.plan.button')}
          </button>
        )}
        {canRun && (
          <button
            className="btn ghost small"
            title={t('sql.runHint')}
            onClick={() => useSql.getState().open({ sql: formatted, parameters })}
          >
            <Play size={12} /> {t('sql.runButton')}
          </button>
        )}
      </figcaption>
      <pre>
        {tokens.map((token, i) =>
          token.kind === 'text' ? (
            token.text
          ) : (
            <span key={i} className={`sql-${token.kind}`}>
              {token.text}
            </span>
          ),
        )}
      </pre>
    </figure>
  );
}
