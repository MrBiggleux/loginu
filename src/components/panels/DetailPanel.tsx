import { Copy, Crosshair, EyeOff, MousePointerClick, Timer, Waypoints, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { backend } from '../../lib/backend';
import { useLocale, useT } from '../../i18n';
import { columnLabel } from '../../lib/labels';
import { sourceColor } from '../../lib/presets';
import { levelTone } from '../../lib/rules';
import { durationLabel, timeWindow, TIME_GROUP } from '../../lib/timeWindow';
import { formatCount, formatOffset } from '../../lib/text';
import { CORRELATION_COLUMN, SOURCE_COLUMN, type EntryDetail, type Related } from '../../lib/types';
import { followId } from '../../store/actions';
import { useViews, type ViewTab } from '../../store/views';
import { Highlighted } from '../LogTable';

const WINDOWS = [5, 30, 120];

/** Détail de l'évènement sélectionné : texte complet, toutes les colonnes, fenêtres de temps. */
export function DetailPanel({ tab }: { tab: ViewTab }) {
  const t = useT();
  if (!tab.selected) {
    return (
      <div className="panel-empty centered">
        <MousePointerClick size={22} />
        {t('detail.placeholder')}
      </div>
    );
  }
  return <Detail tab={tab} source={tab.selected.source} index={tab.selected.index} />;
}

function Detail({
  tab,
  source: sourceIndex,
  index,
}: {
  tab: ViewTab;
  source: number;
  index: number;
}) {
  const [detail, setDetail] = useState<EntryDetail | null>(null);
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

  if (!detail) return <section className="detail" />;

  const source = tab.sources[detail.source];
  const levelIndex = tab.columns.findIndex((c) => c.name === 'level');
  const level = levelIndex >= 0 ? detail.fields[levelIndex] : '';
  const fields = tab.columns
    .map((c, i) => ({ name: c.name, value: detail.fields[i] ?? '' }))
    .filter((f) => f.value.trim() && f.name !== SOURCE_COLUMN);

  return (
    <section className="detail">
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
      <div className="detail-body">
        <div className="detail-fields">
          {fields.map((f) => (
            <div key={f.name} className="detail-field">
              <span className="key" title={f.name}>
                {columnLabel(f.name, t)}
              </span>
              <span className="value">{f.value}</span>
            </div>
          ))}
        </div>
        <div className="detail-main">
          <pre className="detail-raw">
            <Highlighted text={detail.raw} ranges={detail.highlights} />
          </pre>
          <RelatedEvents tab={tab} detail={detail} />
        </div>
      </div>
    </section>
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
