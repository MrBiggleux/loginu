import { ChartNoAxesColumn, ChevronDown } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useLocale, useT } from '../../i18n';
import { backend } from '../../lib/backend';
import { columnLabel } from '../../lib/labels';
import { sourceColor } from '../../lib/presets';
import { levelTone } from '../../lib/rules';
import { formatCount, formatDuration, formatPercent } from '../../lib/text';
import { timeRange, TIME_GROUP } from '../../lib/timeWindow';
import {
  LINE_COLUMN,
  RAW_COLUMN,
  SOURCE_COLUMN,
  TIME_COLUMN,
  type Histogram,
  type ValueCount,
} from '../../lib/types';
import { toggleLevel } from '../../store/actions';
import { useStatsPanel, type StatsSectionId } from '../../store/statsPanel';
import { useViews, type ViewTab } from '../../store/views';
import { useWidth } from '../../hooks/useWidth';
import { Timeline } from '../Timeline';
import { useLiveVersion } from '../../hooks/useLiveVersion';

interface Stats {
  histogram: Histogram;
  levels: ValueCount[];
  sources: ValueCount[];
  values: ValueCount[];
}

/** Largeur minimale d'une barre de la chronologie (px), qui fixe le nombre d'intervalles. */
const MIN_SLOT = 6;
const TOP_VALUES = 8;
/** Colonnes sans intérêt pour les « valeurs fréquentes ». */
const SKIPPED = new Set([
  RAW_COLUMN,
  TIME_COLUMN,
  LINE_COLUMN,
  SOURCE_COLUMN,
  'timestamp',
  'message',
]);

/**
 * Statistiques de la vue filtrée : chiffres clés, chronologie (erreurs et avertissements
 * mis en évidence), niveaux, sources et valeurs les plus fréquentes d'une colonne.
 * Chaque graphique est aussi un filtre : un clic restreint la vue.
 */
export function StatsPanel({ tab }: { tab: ViewTab }) {
  const t = useT();
  const [chart, setChart] = useState<HTMLDivElement | null>(null);
  const width = useWidth(chart);
  const columns = tab.columns.filter((c) => !SKIPPED.has(c.name) && c.name !== 'level');
  const [chosen, setChosen] = useState<string | null>(null);
  // Par défaut, la première colonne du fichier (logger, thread…) plutôt qu'une colonne calculée.
  const fallback = columns.find((c) => !c.name.startsWith('@')) ?? columns[0];
  const column = columns.find((c) => c.name === chosen)?.name ?? fallback?.name ?? null;
  const buckets = Math.max(12, Math.min(120, Math.floor(width / MIN_SLOT)));
  const stats = useStats(tab, width > 0 ? buckets : 0, column);

  if (tab.sources.length === 0) {
    return (
      <div className="panel-empty centered">
        <ChartNoAxesColumn size={22} />
        {t('stats.empty')}
      </div>
    );
  }

  const hasLevel = tab.columns.some((c) => c.name === 'level');
  const matched = tab.stats.matched;
  const pick = (from: number, to: number) =>
    void useViews.getState().addFilters(tab.id, timeRange(from, to), TIME_GROUP);

  return (
    <div className="stats-panel">
      <Section id="summary" title={t('stats.summary')}>
        <Tiles tab={tab} histogram={stats?.histogram ?? null} hasLevel={hasLevel} />
      </Section>

      <section className="stats-section">
        <header>
          <h4>{t('stats.timeline')}</h4>
          {stats && stats.histogram.step > 0 && (
            <span className="field-label">
              {t('stats.perStep', { step: formatDuration(stats.histogram.step) })}
            </span>
          )}
        </header>
        <div ref={setChart} className="timeline-host">
          {stats && width > 0 && (
            <Timeline histogram={stats.histogram} width={width} hasLevel={hasLevel} onPick={pick} />
          )}
        </div>
        {stats && stats.histogram.untimed > 0 && (
          <p className="stats-note">{t('stats.untimed', { count: stats.histogram.untimed })}</p>
        )}
        {stats && stats.histogram.buckets.length > 0 && (
          <p className="stats-note">{t('stats.timelineHint')}</p>
        )}
      </section>

      {matched === 0 && <p className="panel-empty">{t('stats.none')}</p>}

      {hasLevel && stats && stats.levels.length > 0 && (
        <Section id="levels" title={t('stats.levels')}>
          <BarList
            total={matched}
            items={stats.levels.map((l) => {
              const tone = levelTone(l.value);
              return {
                key: l.value,
                label: l.value || t('common.emptyValue'),
                count: l.count,
                color: tone ? `var(--${tone})` : 'var(--text-faint)',
                title: t('stats.filterLevel'),
                onClick: l.value ? () => toggleLevel(tab, l.value) : undefined,
              };
            })}
          />
        </Section>
      )}

      {tab.sources.length > 1 && stats && stats.sources.length > 0 && (
        <Section id="sources" title={t('stats.sources')}>
          <BarList
            total={matched}
            items={stats.sources.map((s) => ({
              key: s.value,
              label: s.value,
              count: s.count,
              color: sourceColor(
                Math.max(
                  0,
                  tab.sources.findIndex((x) => x.name === s.value),
                ),
              ),
            }))}
          />
        </Section>
      )}

      {column && stats && stats.values.length > 0 && (
        <Section
          id="values"
          title={t('stats.topValues')}
          extra={
            <select
              className="select small"
              value={column}
              onChange={(e) => setChosen(e.target.value)}
              aria-label={t('common.column')}
            >
              {columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {columnLabel(c.name, t)}
                </option>
              ))}
            </select>
          }
        >
          <BarList
            total={matched}
            items={stats.values.map((v) => ({
              key: v.value,
              label: v.value || t('common.emptyValue'),
              count: v.count,
              color: 'var(--accent)',
              title: t('stats.filterValue'),
              onClick: () =>
                void useViews.getState().addFilters(tab.id, [
                  {
                    column,
                    op: v.value ? 'equals' : 'empty',
                    value: v.value,
                    values: [],
                    caseSensitive: true,
                    enabled: true,
                  },
                ]),
            }))}
          />
        </Section>
      )}
    </div>
  );
}

/**
 * Section repliable : clic sur son titre (ou Entrée), état gardé d'une session à l'autre.
 * Astuce CSS : la hauteur s'anime grâce à `grid-template-rows` (de 0fr à 1fr), sans
 * mesurer le contenu.
 */
function Section({
  id,
  title,
  extra,
  children,
}: {
  id: StatsSectionId;
  title: string;
  /** Commandes de l'en-tête (choix de colonne…), masquées quand la section est repliée. */
  extra?: ReactNode;
  children: ReactNode;
}) {
  const folded = useStatsPanel((s) => s.folded.includes(id));
  const toggle = useStatsPanel((s) => s.toggle);
  const body = useId();
  const t = useT();
  return (
    <section className={`stats-section collapsible${folded ? ' folded' : ''}`}>
      <header>
        <button
          className="stats-section-toggle"
          aria-expanded={!folded}
          aria-controls={body}
          title={folded ? t('stats.expand') : t('stats.collapse')}
          onClick={() => toggle(id)}
        >
          <ChevronDown size={13} className="chevron" />
          <h4>{title}</h4>
        </button>
        {!folded && extra}
      </header>
      <div id={body} className="stats-section-body" inert={folded}>
        <div>{children}</div>
      </div>
    </section>
  );
}

/** Chiffres clés : évènements affichés, erreurs, avertissements, période couverte. */
function Tiles({
  tab,
  histogram,
  hasLevel,
}: {
  tab: ViewTab;
  histogram: Histogram | null;
  hasLevel: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const { matched, total } = tab.stats;
  const totals = histogram?.totals;
  const { first, last } = histogram ?? { first: null, last: null };
  // Sur une même journée, les heures suffisent ; les secondes pour moins d'une heure.
  const sameDay =
    first !== null &&
    last !== null &&
    new Date(first).toDateString() === new Date(last).toDateString();
  const time = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      ...(sameDay ? {} : { day: '2-digit', month: '2-digit' }),
      hour: '2-digit',
      minute: '2-digit',
      ...(sameDay && last! - first! < 3_600_000 ? { second: '2-digit' } : {}),
    });

  return (
    <div className="stat-tiles">
      <div className="stat-tile">
        <span className="stat-label">{t('stats.events')}</span>
        <span className="stat-value">{formatCount(matched)}</span>
        <span className="stat-sub">
          {matched < total
            ? t('stats.ofTotal', { total: formatCount(total) })
            : t('stats.wholeView')}
        </span>
      </div>
      <div className="stat-tile">
        <span className="stat-label">{t('stats.period')}</span>
        <span className="stat-value">
          {first !== null && last !== null ? formatDuration(last - first) : '—'}
        </span>
        <span className="stat-sub">
          {first !== null && last !== null
            ? `${time(first)} → ${time(last)}`
            : !!histogram?.untimed && t('stats.noTime')}
        </span>
      </div>
      {hasLevel && (
        <>
          <div className="stat-tile">
            <span className="stat-label">
              <span className="dot" style={{ color: 'var(--error)' }} />
              {t('stats.errors')}
            </span>
            <span className="stat-value">{totals ? formatCount(totals.errors) : '—'}</span>
            <span className="stat-sub">
              {totals && t('stats.share', { percent: formatPercent(totals.errors, matched) })}
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">
              <span className="dot" style={{ color: 'var(--warn)' }} />
              {t('stats.warnings')}
            </span>
            <span className="stat-value">{totals ? formatCount(totals.warnings) : '—'}</span>
            <span className="stat-sub">
              {totals && t('stats.share', { percent: formatPercent(totals.warnings, matched) })}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

interface BarItem {
  key: string;
  label: string;
  count: number;
  color: string;
  title?: string;
  onClick?: () => void;
}

/** Barres horizontales étiquetées : libellé, nombre et part de la vue filtrée. */
function BarList({ items, total }: { items: BarItem[]; total: number }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ul className="stat-bars">
      {items.map((item) => (
        <li key={item.key}>
          <button
            className="stat-bar"
            disabled={!item.onClick}
            title={item.title}
            onClick={item.onClick}
          >
            <span className="stat-bar-label">
              <span className="dot" style={{ color: item.color }} />
              <span className="text">{item.label}</span>
            </span>
            <span className="stat-bar-count">{formatCount(item.count)}</span>
            <span className="stat-bar-percent">{formatPercent(item.count, total)}</span>
            <span className="stat-bar-track">
              <span
                className="stat-bar-fill"
                style={{ width: `${(item.count / max) * 100}%`, background: item.color }}
              />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Charge les statistiques, puis les recalcule quand la vue change (filtre ; nouvelles
 * lignes au plus toutes les 1,5 s pendant un suivi en temps réel).
 */
function useStats(tab: ViewTab, buckets: number, column: string | null) {
  const [stats, setStats] = useState<Stats | null>(null);
  const hasLevel = tab.columns.some((c) => c.name === 'level');
  const merged = tab.sources.length > 1;
  const version = useLiveVersion(tab.generation, tab.dataVersion, 1500);

  useEffect(() => {
    if (buckets === 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const none = Promise.resolve<ValueCount[]>([]);
      Promise.all([
        backend.histogram(tab.id, buckets),
        hasLevel ? backend.distinctValues(tab.id, 'level', 12, true) : none,
        merged ? backend.distinctValues(tab.id, SOURCE_COLUMN, 12, true) : none,
        column ? backend.distinctValues(tab.id, column, TOP_VALUES, true) : none,
      ])
        .then(([histogram, levels, sources, values]) => {
          if (!cancelled) setStats({ histogram, levels, sources, values });
        })
        // La vue a pu être fermée entre-temps.
        .catch(() => {});
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab.id, version, buckets, column, hasLevel, merged]);

  return stats;
}
