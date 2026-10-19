import { X } from 'lucide-react';
import { useState } from 'react';
import { useHistogram } from '../hooks/useHistogram';
import { useWidth } from '../hooks/useWidth';
import { useLocale, useT } from '../i18n';
import { formatDuration } from '../lib/text';
import { describeTimeWindow, timeRange, TIME_GROUP } from '../lib/timeWindow';
import { useViews, type ViewTab } from '../store/views';
import { ChartLegend, Timeline } from './Timeline';

/** Largeur minimale d'une barre (px), qui fixe le nombre d'intervalles. */
const MIN_SLOT = 5;

/**
 * Chronologie au-dessus de la grille : un glisser (ou un clic) filtre la période, et la
 * chronologie se recentre sur elle ; « Toute la période » retire ce filtre.
 */
export function TimelineStrip({ tab }: { tab: ViewTab }) {
  const t = useT();
  const locale = useLocale();
  const [chart, setChart] = useState<HTMLDivElement | null>(null);
  const width = useWidth(chart);
  const buckets = Math.max(20, Math.min(240, Math.floor(width / MIN_SLOT)));
  const histogram = useHistogram(tab, width > 0 ? buckets : 0);
  const hasLevel = tab.columns.some((c) => c.name === 'level');
  const period = tab.query.filters.filter((f) => f.group === TIME_GROUP);
  const { addFilters } = useViews.getState();

  // Sans horodatage, la chronologie n'a rien à montrer : elle ne prend pas de place.
  if (histogram && histogram.buckets.length === 0 && period.length === 0) return null;

  return (
    <section className="timeline-strip" aria-label={t('stats.timeline')}>
      <header>
        <span className="title">{t('stats.timeline')}</span>
        {histogram && histogram.step > 0 && (
          <span className="step">
            {t('stats.perStep', { step: formatDuration(histogram.step) })}
          </span>
        )}
        <span className="hint">{t('timeline.hint')}</span>
        <span className="spacer" />
        {hasLevel && <ChartLegend />}
        {period.length > 0 && (
          <button
            className="chip on period"
            title={t('timeline.clear')}
            onClick={() => void addFilters(tab.id, [], TIME_GROUP)}
          >
            {describeTimeWindow(period, t, locale)}
            <X size={12} />
          </button>
        )}
      </header>
      <div ref={setChart} className="timeline-host">
        {histogram && width > 0 && (
          <Timeline
            histogram={histogram}
            width={width}
            hasLevel={hasLevel}
            plotHeight={38}
            compact
            onPick={(from, to) => void addFilters(tab.id, timeRange(from, to), TIME_GROUP)}
          />
        )}
      </div>
    </section>
  );
}
