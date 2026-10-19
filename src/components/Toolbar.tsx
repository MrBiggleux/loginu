import { ArrowDownToLine, Clock, Pause, Play, RotateCw, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import { backend } from '../lib/backend';
import { levelTone } from '../lib/rules';
import { formatCount } from '../lib/text';
import type { ValueCount } from '../lib/types';
import { matches } from '../lib/shortcuts';
import { LEVELS_GROUP, toggleLevel } from '../store/actions';
import { useViews, type ViewTab } from '../store/views';
import { Popover } from './Popover';

export function Toolbar({ tab }: { tab: ViewTab }) {
  const { toggleLive, setFollow, reload } = useViews.getState();
  const t = useT();
  const { matched, total } = tab.stats;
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
  const total = tab.stats.total;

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
  }, [tab.id, hasLevel, total]);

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
