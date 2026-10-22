import {
  ArrowDownToLine,
  ChartNoAxesColumn,
  Clock,
  FileDown,
  ListCollapse,
  ListTree,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCw,
  Search,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import { backend } from '../lib/backend';
import { levelTone } from '../lib/rules';
import { formatCount } from '../lib/text';
import { columnLabel } from '../lib/labels';
import {
  LINE_COLUMN,
  RAW_COLUMN,
  TIME_COLUMN,
  type ExportFormat,
  type GroupOrder,
  type ValueCount,
} from '../lib/types';
import { matches, modLabel, shortcutLabel } from '../lib/shortcuts';
import { useLayout } from '../store/layout';
import { exportView, LEVELS_GROUP, markedCount, toggleLevel } from '../store/actions';
import { useSettings } from '../store/settings';
import { useViews, type ViewTab } from '../store/views';
import { Popover } from './Popover';
import { Segmented } from './ui';
import { useLiveVersion } from '../hooks/useLiveVersion';

export function Toolbar({ tab }: { tab: ViewTab }) {
  const { toggleLive, setFollow, reload } = useViews.getState();
  const t = useT();
  const { matched, total } = tab.stats;
  const showTimeline = useSettings((s) => s.showTimeline);
  const focus = useLayout((s) => s.focus);
  const setFocus = useLayout((s) => s.setFocus);
  return (
    <div className="toolbar">
      <SearchBox tab={tab} />
      <LevelChips tab={tab} />
      <div className="spacer" />
      <span className="counter">
        {matched === total ? (
          t('common.events', { count: total })
        ) : (
          <>
            <strong>{formatCount(matched)}</strong> / {t('common.events', { count: total })}
          </>
        )}
      </span>
      <GroupControl tab={tab} />
      <ExportControl tab={tab} />
      <button
        className={`icon-btn${showTimeline ? ' active' : ''}`}
        title={showTimeline ? t('timeline.hide') : t('timeline.show')}
        onClick={() => useSettings.getState().set({ showTimeline: !showTimeline })}
      >
        <ChartNoAxesColumn size={16} />
      </button>
      <JumpToTime tab={tab} />
      <button
        className={`icon-btn${tab.follow ? ' active' : ''}`}
        title={t('toolbar.follow')}
        onClick={() => setFollow(tab.id, !tab.follow)}
      >
        <ArrowDownToLine size={16} />
      </button>
      <button
        className={`icon-btn${tab.live ? ' active' : ''}`}
        title={tab.live ? t('toolbar.pause') : t('toolbar.resume')}
        onClick={() => toggleLive(tab.id)}
      >
        {tab.live ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <button className="icon-btn" title={t('toolbar.reload')} onClick={() => reload(tab.id)}>
        <RotateCw size={16} />
      </button>
      <button
        className={`icon-btn${focus ? ' active' : ''}`}
        title={focus ? t('focus.leave') : t('focus.enter', { shortcut: shortcutLabel('focus', t) })}
        aria-pressed={focus}
        onClick={() => setFocus(!focus)}
      >
        {focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>
    </div>
  );
}

/** Recherche plein texte, avec un délai pour ne pas relancer le moteur à chaque touche. */
function SearchBox({ tab }: { tab: ViewTab }) {
  const [text, setText] = useState(tab.query.text);
  const input = useRef<HTMLInputElement>(null);
  const { setQuery } = useViews.getState();
  const t = useT();

  useEffect(() => {
    if (text === tab.query.text) return;
    const timer = setTimeout(() => void setQuery(tab.id, { text }), 180);
    return () => clearTimeout(timer);
  }, [text, tab.id, tab.query.text, setQuery]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matches(e, 'search')) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="search">
      <Search size={15} />
      <input
        ref={input}
        className={`input${tab.queryError ? ' invalid' : ''}`}
        placeholder={t('toolbar.search')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setText('')}
        spellCheck={false}
      />
      <div className="toggles">
        <button
          className={`icon-btn${tab.query.caseSensitive ? ' active' : ''}`}
          title={t('toolbar.caseSensitive')}
          onClick={() => setQuery(tab.id, { caseSensitive: !tab.query.caseSensitive })}
        >
          Aa
        </button>
        <button
          className={`icon-btn${tab.query.regex ? ' active' : ''}`}
          title={t('toolbar.regex')}
          onClick={() => setQuery(tab.id, { regex: !tab.query.regex })}
        >
          .*
        </button>
      </div>
      {!!tab.queryError && <div className="search-error">{describeError(tab.queryError, t)}</div>}
    </div>
  );
}

/** Puces de niveau avec leur nombre d'évènements : un clic filtre sur ce niveau. */
function LevelChips({ tab }: { tab: ViewTab }) {
  const [levels, setLevels] = useState<ValueCount[]>([]);
  const hasLevel = tab.columns.some((c) => c.name === 'level');
  const filter = tab.query.filters.find((f) => f.group === LEVELS_GROUP);
  const selected = new Set(filter?.values ?? []);
  // Nombres de toute la vue : relus quand elle grandit, au plus chaque seconde en direct.
  const version = useLiveVersion(0, tab.stats.total, 1000);

  useEffect(() => {
    if (!hasLevel) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      backend
        .distinctValues(tab.id, 'level', 12)
        .then((values) => !cancelled && setLevels(values.filter((v) => v.value.trim())));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab.id, hasLevel, version]);

  if (!hasLevel || levels.length === 0) return null;

  return (
    <div className="levels">
      {levels.map((l) => (
        <button
          key={l.value}
          className={`chip level-chip${selected.has(l.value) ? ' on' : selected.size ? ' off' : ''}`}
          onClick={() => toggleLevel(tab, l.value)}
        >
          <span className="dot" style={{ color: toneColor(levelTone(l.value)) }} />
          {l.value}
          <span className="count">{formatCount(l.count)}</span>
        </button>
      ))}
    </div>
  );
}

const toneColor = (tone: ReturnType<typeof levelTone>) =>
  tone ? `var(--${tone})` : 'var(--text-faint)';

/** Aller à une heure précise (dans une vue triée par heure). */
function JumpToTime({ tab }: { tab: ViewTab }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const t = useT();

  const go = () => {
    const ms = Date.parse(value.trim().replace(' ', 'T'));
    if (Number.isNaN(ms)) {
      setError(true);
      return;
    }
    void useViews.getState().jumpToTime(tab.id, ms);
    setAnchor(null);
  };

  return (
    <>
      <button
        className="icon-btn"
        title={t('toolbar.jumpToTime')}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <Clock size={16} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={280}>
          <h4>{t('toolbar.jumpToTime')}</h4>
          <div className="form-row">
            <input
              autoFocus
              className={`input mono${error ? ' invalid' : ''}`}
              placeholder="2026-06-12 10:38:46"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(false);
              }}
              onKeyDown={(e) => e.key === 'Enter' && go()}
            />
          </div>
          <div className="form-actions">
            <button className="btn primary small" onClick={go}>
              {t('toolbar.go')}
            </button>
          </div>
        </Popover>
      )}
    </>
  );
}

/** Colonnes sans intérêt pour un regroupement (valeurs presque toutes différentes). */
const UNGROUPABLE = new Set([RAW_COLUMN, LINE_COLUMN, TIME_COLUMN, 'timestamp']);

/** Regroupement des entrées : colonne, ordre des groupes, tout déplier ou replier. */
function GroupControl({ tab }: { tab: ViewTab }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { setGrouping, setAllGroupsOpen } = useViews.getState();
  const t = useT();
  const grouping = tab.grouping;
  const columns = tab.columns.filter((c) => !UNGROUPABLE.has(c.name));
  const order: GroupOrder = grouping?.order ?? 'count';

  return (
    <>
      <button
        className={`btn small group-btn${grouping ? ' active' : ''}`}
        title={t('grouping.title')}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <ListTree size={14} />
        {grouping
          ? t('grouping.active', { column: columnLabel(grouping.column, t) })
          : t('grouping.button')}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={300}>
          <h4>{t('grouping.title')}</h4>
          <div className="form-row">
            <label>{t('grouping.column')}</label>
            <select
              className="select"
              value={grouping?.column ?? ''}
              onChange={(e) =>
                void setGrouping(tab.id, e.target.value ? { column: e.target.value, order } : null)
              }
            >
              <option value="">{t('grouping.none')}</option>
              {columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {columnLabel(c.name, t)}
                </option>
              ))}
            </select>
          </div>
          {grouping && (
            <>
              <div className="form-row">
                <label>{t('grouping.order')}</label>
                <Segmented<GroupOrder>
                  value={order}
                  options={(['count', 'value', 'first'] as const).map((value) => ({
                    value,
                    label: t(`grouping.orders.${value}`),
                  }))}
                  onChange={(value) => void setGrouping(tab.id, { ...grouping, order: value })}
                />
              </div>
              <p className="hint">
                {t('grouping.summary', {
                  groups: t('grouping.groups', { count: tab.groups.length }),
                })}
              </p>
              <div className="form-inline">
                <button className="btn small" onClick={() => setAllGroupsOpen(tab.id, true)}>
                  <ListTree size={13} /> {t('grouping.expandAll')}
                </button>
                <button className="btn small" onClick={() => setAllGroupsOpen(tab.id, false)}>
                  <ListCollapse size={13} /> {t('grouping.collapseAll')}
                </button>
              </div>
            </>
          )}
        </Popover>
      )}
    </>
  );
}

/** Export de la vue filtrée, ou des lignes sélectionnées : texte brut ou CSV. */
function ExportControl({ tab }: { tab: ViewTab }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [format, setFormat] = useState<ExportFormat>('text');
  const marked = markedCount(tab);
  const [onlyMarked, setOnlyMarked] = useState(false);
  const t = useT();
  const scope = onlyMarked && marked > 0 ? 'selection' : 'all';

  return (
    <>
      <button
        className={`icon-btn${anchor ? ' active' : ''}`}
        title={t('export.title')}
        disabled={tab.stats.matched === 0}
        onClick={(e) => {
          setOnlyMarked(marked > 0);
          setAnchor(anchor ? null : e.currentTarget);
        }}
      >
        <FileDown size={16} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={320}>
          <h4>{t('export.title')}</h4>
          <div className="form-row">
            <label>{t('export.format')}</label>
            <Segmented<ExportFormat>
              value={format}
              options={[
                { value: 'text', label: t('export.text') },
                { value: 'csv', label: t('export.csv') },
              ]}
              onChange={setFormat}
            />
            <p className="hint">{format === 'csv' ? t('export.csvHint') : t('export.textHint')}</p>
          </div>
          <div className="form-row">
            <label>{t('export.scope')}</label>
            <div className="radio-list">
              <label className="radio">
                <input
                  type="radio"
                  checked={scope === 'all'}
                  onChange={() => setOnlyMarked(false)}
                />
                {t('export.scopeAll', {
                  events: t('common.events', { count: tab.stats.matched }),
                })}
              </label>
              <label className={`radio${marked === 0 ? ' disabled' : ''}`}>
                <input
                  type="radio"
                  disabled={marked === 0}
                  checked={scope === 'selection'}
                  onChange={() => setOnlyMarked(true)}
                />
                {t('export.scopeSelection', { events: t('common.events', { count: marked }) })}
              </label>
            </div>
            {marked === 0 && <p className="hint">{t('selection.hint', { ctrl: modLabel(t) })}</p>}
          </div>
          <div className="form-actions">
            <button
              className="btn primary small"
              onClick={() => {
                setAnchor(null);
                void exportView(tab, format, scope === 'selection');
              }}
            >
              <FileDown size={13} /> {t('export.action')}
            </button>
          </div>
        </Popover>
      )}
    </>
  );
}
