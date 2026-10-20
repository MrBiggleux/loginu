import { Filter, Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocale, useT, type Translate } from '../i18n';
import { backend } from '../lib/backend';
import { formatCount } from '../lib/text';
import { columnLabel, opLabel } from '../lib/labels';
import { describeTimeWindow, TIME_GROUP } from '../lib/timeWindow';
import {
  LINE_COLUMN,
  RAW_COLUMN,
  type ColumnFilter,
  type FilterOp,
  type ValueCount,
} from '../lib/types';
import { useViews, type ViewTab } from '../store/views';
import { Popover } from './Popover';

/** Les puces de niveau de la barre d'outils représentent déjà leur filtre. */
const OWN_UI_GROUPS = new Set(['levels']);

const FILTER_OPS: FilterOp[] = [
  'contains',
  'notContains',
  'equals',
  'notEquals',
  'matches',
  'notMatches',
  'in',
  'notIn',
  'gt',
  'lt',
  'empty',
  'notEmpty',
];

/** Valeurs listées en entier dans un chip ; au-delà, « a, b, c +12 » (liste complète au survol). */
const SHOWN_VALUES = 3;

/**
 * Libellé d'un filtre, calculé à l'affichage (il suit la langue choisie). Les filtres
 * créés par l'interface (fenêtre de temps, sources ou formats masqués) ont un libellé
 * dédié, déduit de leur groupe. Le libellé reste court : la liste complète des valeurs
 * est dans l'info-bulle du chip.
 */
function describe(filter: ColumnFilter, all: ColumnFilter[], t: Translate, locale: string) {
  const count = filter.values.length;
  const values =
    count > SHOWN_VALUES
      ? t('filters.moreValues', {
          values: filter.values.slice(0, SHOWN_VALUES).join(', '),
          count: count - SHOWN_VALUES,
        })
      : filter.values.join(', ');
  switch (filter.group) {
    case TIME_GROUP:
      return describeTimeWindow(
        all.filter((f) => f.group === TIME_GROUP),
        t,
        locale,
      );
    case 'levels':
      return t('filters.levels', { values });
    // Les noms de fichiers sont longs : au-delà d'un, seul leur nombre est affiché.
    case 'sources':
      return t('filters.hiddenSources', { values, count });
    case 'parsers':
      return t('filters.hiddenParsers', { values, count });
    case 'correlation':
      return t('filters.correlation', { value: filter.value });
  }
  const value = ['in', 'notIn'].includes(filter.op)
    ? values
    : ['empty', 'notEmpty'].includes(filter.op)
      ? ''
      : `« ${filter.value} »`;
  return `${columnLabel(filter.column, t)} ${opLabel(filter.op, t)} ${value}`.trim();
}

export function FilterBar({ tab }: { tab: ViewTab }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { removeFilter, toggleFilter } = useViews.getState();
  const t = useT();
  const locale = useLocale();

  // Un seul chip par groupe de filtres (ex. fenêtre de temps = deux filtres).
  const seen = new Set<string>();
  const visible = tab.query.filters.filter((f) => {
    if (f.group && OWN_UI_GROUPS.has(f.group)) return false;
    if (!f.group) return true;
    if (seen.has(f.group)) return false;
    seen.add(f.group);
    return true;
  });

  return (
    <div className="filters">
      <span className="bar-label">
        <Filter size={11} /> {t('filters.title')}
      </span>
      {visible.map((f) => (
        <span key={f.id} className={`chip filter-chip${f.enabled ? ' on' : ' off'}`}>
          <span
            className="chip-label"
            onClick={() => toggleFilter(tab.id, f.id)}
            title={[...(f.values.length > 1 ? f.values : []), t('filters.toggle')].join('\n')}
          >
            {describe(f, tab.query.filters, t, locale)}
          </span>
          <button
            className="remove"
            onClick={() => removeFilter(tab.id, f.id)}
            aria-label={t('common.remove')}
          >
            ×
          </button>
        </span>
      ))}
      <button className="btn ghost small" onClick={(e) => setAnchor(e.currentTarget)}>
        <Plus size={13} /> {t('filters.add')}
      </button>
      {anchor && <FilterEditor tab={tab} anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  );
}

interface EditorProps {
  tab: ViewTab;
  anchor: HTMLElement | null;
  column?: string;
  onClose: () => void;
}

/** Valeurs proposées au plus pour « fait partie de » (les plus fréquentes). */
const LIST_LIMIT = 200;

/**
 * Création d'un filtre ; pour « fait partie de », liste des valeurs les plus fréquentes,
 * avec une recherche faite par le moteur (identifiants parmi des centaines de milliers).
 */
export function FilterEditor({ tab, anchor, column: initialColumn, onClose }: EditorProps) {
  const [column, setColumn] = useState(initialColumn ?? tab.columns[0]?.name ?? RAW_COLUMN);
  const [op, setOp] = useState<FilterOp>(initialColumn ? 'in' : 'contains');
  const [value, setValue] = useState('');
  const [values, setValues] = useState<Set<string>>(new Set());
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [search, setSearch] = useState('');
  // Liste reçue, et la colonne et la recherche qu'elle concerne : en attente tant
  // qu'elles diffèrent des actuelles (sans remise à zéro dans l'effet).
  const [list, setList] = useState<{ key: string; values: ValueCount[] } | null>(null);
  const needsList = op === 'in' || op === 'notIn';
  // Pseudo-colonnes (texte brut, n° de ligne) : pas de liste de valeurs. La corrélation,
  // la source ou le format sont de vraies colonnes de la vue.
  const listable = tab.columns.some((c) => c.name === column);
  const key = `${column}\u0000${search.trim()}`;
  const loading = list?.key !== key;
  const t = useT();

  useEffect(() => {
    if (!needsList || !listable) return;
    let cancelled = false;
    const query = search.trim();
    // Saisie de la recherche : une requête quand la frappe s'arrête.
    const timer = setTimeout(
      () =>
        void backend
          .distinctValues(tab.id, column, LIST_LIMIT, false, query)
          .catch(() => [])
          .then((values) => !cancelled && setList({ key: `${column}\u0000${query}`, values })),
      query ? 200 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab.id, column, needsList, listable, search]);
  const shown = list?.values ?? [];
  // Valeurs cochées absentes de la liste affichée (autre recherche) : gardées en tête.
  const kept = [...values].filter((v) => !shown.some((d) => d.value === v));

  const submit = () => {
    void useViews
      .getState()
      .addFilters(tab.id, [
        { column, op, value, values: [...values], caseSensitive, enabled: true },
      ]);
    onClose();
  };

  const toggle = (v: string) => {
    const next = new Set(values);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    setValues(next);
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={340}>
      <h4>{t('filters.newFilter')}</h4>
      <div className="form-row">
        <label>{t('common.column')}</label>
        <select
          className="select"
          value={column}
          onChange={(e) => {
            setColumn(e.target.value);
            setSearch('');
            setValues(new Set());
          }}
        >
          {tab.columns.map((c) => (
            <option key={c.name} value={c.name}>
              {columnLabel(c.name, t)}
            </option>
          ))}
          <option value={RAW_COLUMN}>{columnLabel(RAW_COLUMN, t)}</option>
          <option value={LINE_COLUMN}>{columnLabel(LINE_COLUMN, t)}</option>
        </select>
      </div>
      <div className="form-row">
        <label>{t('common.condition')}</label>
        <select className="select" value={op} onChange={(e) => setOp(e.target.value as FilterOp)}>
          {FILTER_OPS.map((key) => (
            <option key={key} value={key}>
              {opLabel(key, t)}
            </option>
          ))}
        </select>
      </div>
      {needsList && !listable ? (
        <p className="field-label">{t('filters.noList')}</p>
      ) : needsList ? (
        <>
          <div className="value-search">
            <Search size={12} />
            <input
              autoFocus
              className="input mono"
              value={search}
              placeholder={t('filters.searchValues')}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="value-list">
            {kept.map((v) => (
              <label key={`kept:${v}`} className="value-item">
                <input type="checkbox" checked onChange={() => toggle(v)} />
                <span className="text">{v || t('common.emptyValue')}</span>
              </label>
            ))}
            {loading && <div className="field-label">{t('common.loading')}</div>}
            {!loading && shown.length === 0 && (
              <div className="field-label">{t('filters.noValues')}</div>
            )}
            {!loading &&
              shown.map((v) => (
                <label key={v.value} className="value-item">
                  <input
                    type="checkbox"
                    checked={values.has(v.value)}
                    onChange={() => toggle(v.value)}
                  />
                  <span className="text">{v.value || t('common.emptyValue')}</span>
                  <span className="count">{formatCount(v.count)}</span>
                </label>
              ))}
          </div>
          {!loading && shown.length === LIST_LIMIT && (
            <p className="field-label value-hint">
              {t('filters.listLimited', { count: LIST_LIMIT })}
            </p>
          )}
        </>
      ) : (
        op !== 'empty' &&
        op !== 'notEmpty' && (
          <div className="form-row">
            <label>{t('common.value')}</label>
            <input
              autoFocus
              className="input mono"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
            <label className="form-inline field-label">
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />
              {t('common.caseSensitive')}
            </label>
          </div>
        )
      )}
      <div className="form-actions">
        <button className="btn small" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="btn primary small" onClick={submit}>
          {t('common.add')}
        </button>
      </div>
    </Popover>
  );
}
