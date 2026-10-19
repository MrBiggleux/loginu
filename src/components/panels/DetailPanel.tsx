import { Copy, Crosshair, MousePointerClick, Timer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { backend } from '../../lib/backend';
import { useLocale, useT } from '../../i18n';
import { columnLabel } from '../../lib/labels';
import { sourceColor } from '../../lib/presets';
import { levelTone } from '../../lib/rules';
import { durationLabel, timeWindow, TIME_GROUP } from '../../lib/timeWindow';
import { SOURCE_COLUMN, type EntryDetail } from '../../lib/types';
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
        <pre className="detail-raw">
          <Highlighted text={detail.raw} ranges={detail.highlights} />
        </pre>
      </div>
    </section>
  );
}
