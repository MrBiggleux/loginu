import { describe, expect, it } from 'vitest';
import { translate, type Translate } from '../i18n';
import { formatDuration } from './text';
import { describeTimeWindow, timeRange, timeWindow } from './timeWindow';
import type { ColumnFilter } from './types';

const fr: Translate = (key, params) => translate('fr', key, params);
const withIds = (filters: Omit<ColumnFilter, 'id'>[]) =>
  filters.map((f, i) => ({ ...f, id: String(i) }));

describe('fenêtres de temps', () => {
  const ts = new Date(2026, 9, 19, 9, 41, 30).getTime();

  it('décrit une fenêtre autour d’un instant', () => {
    expect(describeTimeWindow(withIds(timeWindow(ts, 30)), fr, 'fr-FR')).toBe(
      '±30 s autour de 09:41:30',
    );
  });

  it('décrit une période choisie dans les statistiques par ses bornes', () => {
    const filters = withIds(timeRange(ts, ts + 30_000));
    expect(filters.map((f) => [f.op, Number(f.value)])).toEqual([
      ['gt', ts - 1],
      ['lt', ts + 30_000],
    ]);
    expect(describeTimeWindow(filters, fr, 'fr-FR')).toBe('De 09:41:30 à 09:42:00');
  });
});

describe('durées', () => {
  it('garde les deux plus grandes unités', () => {
    expect(formatDuration(0)).toBe('0 s');
    expect(formatDuration(90_000)).toBe('1 min 30 s');
    expect(formatDuration((3 * 60 + 12) * 60_000 + 5_000)).toBe('3 h 12 min');
    expect(formatDuration(3_600_000)).toBe('1 h');
  });
});
