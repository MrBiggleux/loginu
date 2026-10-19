import { useState, type PointerEvent } from 'react';
import { useLocale, useT } from '../i18n';
import { formatCount } from '../lib/text';
import type { Bucket, Histogram } from '../lib/types';

/** Marge du haut (libellé du maximum) et hauteur de l'axe (px). */
const TOP = 14;
const AXIS = 16;
const DAY = 86_400_000;

interface Props {
  histogram: Histogram;
  width: number;
  hasLevel: boolean;
  /** Période choisie par un clic ou un glisser : [from, to[. */
  onPick: (from: number, to: number) => void;
  /** Hauteur de la zone des barres (px). */
  plotHeight?: number;
  /** Version réduite (au-dessus de la grille) : sans maximum ni légende, infobulle en dessous. */
  compact?: boolean;
}

/**
 * Chronologie de la vue filtrée : une barre par intervalle, empilée (autres, avertissements,
 * erreurs). Survol : détail de l'intervalle. Clic ou glisser : filtre sur la période.
 */
export function Timeline({
  histogram,
  width,
  hasLevel,
  onPick,
  plotHeight = 92,
  compact = false,
}: Props) {
  const t = useT();
  const locale = useLocale();
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const { buckets, start, step } = histogram;
  const n = buckets.length;
  if (n === 0) return <p className="stats-note">{t('stats.noTime')}</p>;

  const slot = width / n;
  const gap = slot >= 6 ? 2 : 1;
  const barWidth = Math.max(1, slot - gap);
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const top = compact ? 2 : TOP;
  const baseline = top + plotHeight;
  // Repères de l'axe : un tous les ~180 px, le premier et le dernier aux extrémités.
  const ticks = Math.max(2, Math.min(7, Math.floor(width / 180)));

  /** Début de l'intervalle `i` (ou fin du précédent). */
  const end = (i: number) => start + i * step;
  const spansDays = new Date(end(0)).toDateString() !== new Date(end(n) - 1).toDateString();
  const format = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      ...(spansDays || step >= DAY ? { day: '2-digit', month: '2-digit' } : {}),
      ...(step < DAY ? { hour: '2-digit', minute: '2-digit' } : {}),
      ...(step < 60_000 ? { second: '2-digit' } : {}),
    });

  const indexAt = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor((e.clientX - rect.left) / slot)));
  };
  const range = drag
    ? [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)]
    : hover !== null
      ? [hover, hover]
      : null;

  return (
    <div className="timeline">
      <svg
        width={width}
        height={baseline + AXIS}
        role="img"
        aria-label={t('stats.timeline')}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const i = indexAt(e);
          setDrag({ from: i, to: i });
        }}
        onPointerMove={(e) => {
          const i = indexAt(e);
          setHover(i);
          if (drag) setDrag({ ...drag, to: i });
        }}
        onPointerUp={() => {
          if (!drag) return;
          const [lo, hi] = [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)];
          setDrag(null);
          onPick(end(lo), end(hi + 1));
        }}
        onPointerLeave={() => !drag && setHover(null)}
      >
        {!compact && (
          <>
            <line className="grid" x1={0} x2={width} y1={top + 0.5} y2={top + 0.5} />
            <text className="axis-label" x={0} y={top - 4}>
              {formatCount(max)}
            </text>
          </>
        )}
        {range && (
          <rect
            className={drag ? 'selection' : 'hover-column'}
            x={range[0] * slot}
            y={top}
            width={(range[1] - range[0] + 1) * slot}
            height={plotHeight}
          />
        )}
        <g className="bars">
          {buckets.map((bucket, i) => (
            <Bar
              key={i}
              bucket={bucket}
              x={i * slot + gap / 2}
              width={barWidth}
              scale={plotHeight / max}
              baseline={baseline}
              hasLevel={hasLevel}
            />
          ))}
        </g>
        <line className="baseline" x1={0} x2={width} y1={baseline + 0.5} y2={baseline + 0.5} />
        {Array.from({ length: ticks }, (_, k) => {
          const i = Math.round((k * n) / (ticks - 1));
          const anchor = k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle';
          return (
            <text
              key={k}
              className="axis-label"
              x={(k * width) / (ticks - 1)}
              y={baseline + AXIS - 3}
              textAnchor={anchor}
            >
              {format(end(i))}
            </text>
          );
        })}
      </svg>

      {range && (
        <Tooltip
          bucket={sum(buckets.slice(range[0], range[1] + 1))}
          label={`${format(end(range[0]))} → ${format(end(range[1] + 1))}`}
          left={Math.max(80, Math.min(width - 80, ((range[0] + range[1] + 1) / 2) * slot))}
          hasLevel={hasLevel}
          below={compact}
        />
      )}

      {hasLevel && !compact && <ChartLegend />}
    </div>
  );
}

/** Légende des couleurs de la chronologie. */
export function ChartLegend() {
  const t = useT();
  return (
    <div className="chart-legend">
      <span>
        <i style={{ background: 'var(--error)' }} />
        {t('stats.errors')}
      </span>
      <span>
        <i style={{ background: 'var(--warn)' }} />
        {t('stats.warnings')}
      </span>
      <span>
        <i style={{ background: 'var(--text-faint)' }} />
        {t('stats.others')}
      </span>
    </div>
  );
}

const sum = (buckets: Bucket[]): Bucket =>
  buckets.reduce(
    (a, b) => ({
      total: a.total + b.total,
      warnings: a.warnings + b.warnings,
      errors: a.errors + b.errors,
    }),
    { total: 0, warnings: 0, errors: 0 },
  );

interface BarProps {
  bucket: Bucket;
  x: number;
  width: number;
  scale: number;
  baseline: number;
  hasLevel: boolean;
}

/**
 * Barre empilée, de bas en haut : autres, avertissements, erreurs. Un segment non vide
 * garde au moins 2 px pour rester visible ; 1 px de fond sépare les segments, et seul
 * le sommet de la barre est arrondi.
 */
function Bar({ bucket, x, width, scale, baseline, hasLevel }: BarProps) {
  if (bucket.total === 0) return null;
  const parts = hasLevel
    ? [
        { value: bucket.total - bucket.warnings - bucket.errors, color: 'var(--text-faint)' },
        { value: bucket.warnings, color: 'var(--warn)' },
        { value: bucket.errors, color: 'var(--error)' },
      ]
    : [{ value: bucket.total, color: 'var(--text-faint)' }];
  const visible = parts.filter((p) => p.value > 0);
  let y = baseline;
  return (
    <>
      {visible.map((part, k) => {
        const height = Math.max(part.value * scale, k === 0 ? 1 : 2);
        const top = k === visible.length - 1;
        const gap = k > 0 && height > 2 ? 1 : 0;
        y -= height;
        const d = path(x, y, width, height - gap, top ? Math.min(2, width / 2, height) : 0);
        return <path key={k} d={d} fill={part.color} />;
      })}
    </>
  );
}

/** Rectangle dont seuls les coins du haut sont arrondis (rayon `r`). */
function path(x: number, y: number, w: number, h: number, r: number) {
  const bottom = y + h;
  return r > 0
    ? `M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${bottom}Z`
    : `M${x},${bottom}V${y}H${x + w}V${bottom}Z`;
}

function Tooltip({
  bucket,
  label,
  left,
  hasLevel,
  below,
}: {
  bucket: Bucket;
  label: string;
  left: number;
  hasLevel: boolean;
  below: boolean;
}) {
  const t = useT();
  return (
    <div className={`chart-tooltip${below ? ' below' : ''}`} style={{ left }}>
      <strong>{label}</strong>
      <span>{t('common.events', { count: bucket.total })}</span>
      {hasLevel && bucket.errors > 0 && (
        <span>
          <i style={{ background: 'var(--error)' }} />
          {t('stats.count', { label: t('stats.errors'), count: formatCount(bucket.errors) })}
        </span>
      )}
      {hasLevel && bucket.warnings > 0 && (
        <span>
          <i style={{ background: 'var(--warn)' }} />
          {t('stats.count', { label: t('stats.warnings'), count: formatCount(bucket.warnings) })}
        </span>
      )}
    </div>
  );
}
