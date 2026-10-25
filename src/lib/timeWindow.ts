import type { Translate } from '../i18n';
import { TIME_COLUMN, type ColumnFilter } from './types';

export const TIME_GROUP = 'time-window';

/** Filtres « ±N secondes autour de cet instant » (un seul groupe à la fois). */
export function timeWindow(ts: number, seconds: number): Omit<ColumnFilter, 'id'>[] {
  const base = {
    column: TIME_COLUMN,
    values: [],
    caseSensitive: false,
    enabled: true,
    group: TIME_GROUP,
  };
  return [
    { ...base, op: 'gt', value: String(ts - seconds * 1000 - 1) },
    { ...base, op: 'lt', value: String(ts + seconds * 1000 + 1) },
  ];
}

/** Filtres « entre `from` (inclus) et `to` (exclu) », dans le même groupe. */
export function timeRange(from: number, to: number): Omit<ColumnFilter, 'id'>[] {
  const [gt, lt] = timeWindow(0, 0);
  return [
    { ...gt, value: String(from - 1) },
    { ...lt, value: String(to) },
  ];
}

/** « 30 s », « 2 min ». */
export const durationLabel = (seconds: number, t: Translate) =>
  seconds >= 60
    ? t('filters.minutes', { count: seconds / 60 })
    : t('filters.seconds', { count: seconds });

/**
 * Libellé d'une fenêtre de temps, recalculé à partir de ses bornes : il suit ainsi la
 * langue choisie (rien n'est stocké en texte).
 */
export function describeTimeWindow(
  filters: Pick<ColumnFilter, 'op' | 'value'>[],
  t: Translate,
  locale: string,
) {
  const gt = Number(filters.find((f) => f.op === 'gt')?.value);
  const lt = Number(filters.find((f) => f.op === 'lt')?.value);
  if (Number.isNaN(gt) || Number.isNaN(lt)) return '';
  const seconds = Math.round((lt - gt - 2) / 2000);
  if (lt - gt - 2 !== seconds * 2000) {
    // Période quelconque (choisie dans les statistiques) : ses bornes.
    const sameDay = new Date(gt + 1).toDateString() === new Date(lt - 1).toDateString();
    const format = (ms: number, withDate: boolean) =>
      new Date(ms).toLocaleString(locale, {
        ...(withDate ? { day: '2-digit', month: '2-digit' } : {}),
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    return t('filters.timeRange', { from: format(gt + 1, !sameDay), to: format(lt, !sameDay) });
  }
  const center = (gt + lt) / 2;
  const time = new Date(center).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return t('filters.timeWindow', { window: durationLabel(seconds, t), time });
}
