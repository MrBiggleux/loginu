import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { FORMAT_KINDS, formatLabel, profileLabel, type ParserProfile } from '../../lib/presets';
import { uid } from '../../lib/text';
import { RAW_COLUMN, type CustomColumn, type FormatKind } from '../../lib/types';
import { useSettings } from '../../store/settings';
import { useViews } from '../../store/views';
import { Switch } from '../ui';

export function FormatsTab() {
  const profiles = useSettings((s) => s.profiles);
  const { set, addProfile, resetProfiles } = useSettings.getState();
  const t = useT();

  const move = (index: number, delta: number) => {
    const next = [...profiles];
    const [p] = next.splice(index, 1);
    next.splice(index + delta, 0, p);
    set({ profiles: next });
  };

  return (
    <section className="section">
      <h3>{t('settings.formats.title')}</h3>
      <p className="hint">{t('settings.formats.hint')}</p>
      {profiles.map((p, i) => (
        <ProfileCard
          key={p.id}
          profile={p}
          first={i === 0}
          last={i === profiles.length - 1}
          onMove={(d) => move(i, d)}
        />
      ))}
      <div className="form-inline">
        <button
          className="btn"
          onClick={() =>
            addProfile({
              id: uid(),
              name: t('settings.formats.newFormat'),
              format: 'regex',
              pattern: String.raw`^(?<timestamp>\S+ \S+) (?<level>\w+) (?<message>.*)$`,
              multiline: true,
              customColumns: [],
              defaultLevel: '',
              sample: '2026-10-19 09:41:02 INFO Exemple',
            })
          }
        >
          <Plus size={14} /> {t('settings.formats.newFormat')}
        </button>
        <button className="btn ghost" onClick={resetProfiles}>
          <RotateCcw size={14} /> {t('settings.formats.reset')}
        </button>
      </div>
    </section>
  );
}

interface CardProps {
  profile: ParserProfile;
  first: boolean;
  last: boolean;
  onMove: (delta: number) => void;
}

function ProfileCard({ profile, first, last, onMove }: CardProps) {
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { updateProfile, removeProfile, addProfile } = useSettings.getState();
  const usedBy = useViews(
    (s) =>
      s.tabs.filter(
        (tab) =>
          tab.sources.some((source) => source.profileId === profile.id) ||
          tab.folders.some((folder) => folder.profileId === profile.id),
      ).length,
  );
  const t = useT();
  const label = profileLabel(profile, t);

  const update = (patch: Partial<ParserProfile>) => {
    updateProfile(profile.id, patch);
    setDirty(true);
  };
  const regexError = profile.format === 'regex' ? checkRegex(profile.pattern) : null;
  const groups = groupNames(profile.pattern);

  const setCustom = (index: number, patch: Partial<CustomColumn>) =>
    update({
      customColumns: profile.customColumns.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    });

  return (
    <div className="card">
      <div className="card-head">
        <button
          className="icon-btn small"
          onClick={() => setOpen(!open)}
          aria-label={t('common.details')}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <span className="name" onClick={() => setOpen(!open)}>
          {label}
        </span>
        <span className="field-label">{formatLabel(profile.format, t)}</span>
        <button
          className="icon-btn small"
          disabled={first}
          onClick={() => onMove(-1)}
          aria-label={t('common.moveUp')}
        >
          <ArrowUp size={13} />
        </button>
        <button
          className="icon-btn small"
          disabled={last}
          onClick={() => onMove(1)}
          aria-label={t('common.moveDown')}
        >
          <ArrowDown size={13} />
        </button>
        <button
          className="icon-btn small"
          title={t('common.duplicate')}
          onClick={() =>
            addProfile({
              ...profile,
              id: uid(),
              name: t('settings.formats.copySuffix', { name: label }),
            })
          }
        >
          <Copy size={13} />
        </button>
        <button
          className="icon-btn small"
          title={t('common.delete')}
          onClick={() => removeProfile(profile.id)}
        >
          <Trash2 size={13} />
        </button>
      </div>
      {open && (
        <div className="card-body">
          <div className="grid-2" style={{ marginTop: 10 }}>
            <div className="form-row">
              <label>{t('common.name')}</label>
              <input
                className="input"
                value={label}
                onChange={(e) => update({ name: e.target.value })}
              />
            </div>
            <div className="form-row">
              <label>{t('settings.formats.type')}</label>
              <select
                className="select"
                value={profile.format}
                onChange={(e) => update({ format: e.target.value as FormatKind })}
              >
                {FORMAT_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {formatLabel(kind, t)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {profile.format === 'regex' && (
            <>
              <div className="form-row">
                <label>{t('settings.formats.pattern')}</label>
                <textarea
                  className={`input${regexError ? ' invalid' : ''}`}
                  rows={3}
                  value={profile.pattern}
                  spellCheck={false}
                  onChange={(e) => update({ pattern: e.target.value })}
                />
                {regexError && (
                  <span className="field-label" style={{ color: 'var(--error)' }}>
                    {regexError}
                  </span>
                )}
              </div>
              <div className="setting">
                <div>
                  <div>{t('settings.formats.multiline')}</div>
                  <div className="desc">{t('settings.formats.multilineHint')}</div>
                </div>
                <Switch on={profile.multiline} onChange={(multiline) => update({ multiline })} />
              </div>
            </>
          )}

          <div className="form-row" style={{ marginTop: 10 }}>
            <label>{t('settings.formats.defaultLevel')}</label>
            <input
              className="input mono"
              placeholder={t('settings.formats.defaultLevelPlaceholder')}
              value={profile.defaultLevel}
              onChange={(e) => update({ defaultLevel: e.target.value })}
              style={{ width: 160 }}
            />
          </div>

          <div className="form-row">
            <label>{t('settings.formats.customColumns')}</label>
            {profile.customColumns.map((c, i) => (
              <div key={i} className="custom-col">
                <input
                  className="input"
                  placeholder={t('settings.formats.customName')}
                  value={c.name}
                  onChange={(e) => setCustom(i, { name: e.target.value })}
                />
                <input
                  className="input mono"
                  list={`sources-${profile.id}`}
                  placeholder={t('settings.formats.customSource')}
                  value={c.source}
                  onChange={(e) => setCustom(i, { source: e.target.value })}
                />
                <input
                  className={`input mono${checkRegex(c.pattern) ? ' invalid' : ''}`}
                  placeholder="user=(?<value>\w+)"
                  value={c.pattern}
                  onChange={(e) => setCustom(i, { pattern: e.target.value })}
                />
                <button
                  className="icon-btn"
                  aria-label={t('common.remove')}
                  onClick={() =>
                    update({ customColumns: profile.customColumns.filter((_, j) => j !== i) })
                  }
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <datalist id={`sources-${profile.id}`}>
              <option value={RAW_COLUMN}>{t('columns.raw')}</option>
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            <div>
              <button
                className="btn small"
                onClick={() =>
                  update({
                    customColumns: [
                      ...profile.customColumns,
                      { name: '', source: RAW_COLUMN, pattern: '' },
                    ],
                  })
                }
              >
                <Plus size={13} /> {t('settings.formats.addCustomColumn')}
              </button>
            </div>
          </div>

          <Tester profile={profile} onSample={(sample) => update({ sample })} />

          <div className="form-actions">
            <button
              className="btn primary small"
              disabled={!dirty || usedBy === 0 || !!regexError}
              onClick={() => {
                void useViews.getState().reapplyProfile(profile.id);
                setDirty(false);
              }}
            >
              {usedBy > 0
                ? t('settings.formats.applyCount', { count: usedBy })
                : t('settings.formats.apply')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Test du motif sur un exemple. Il utilise les regex JavaScript : la syntaxe est très
 * proche de celle du moteur Rust, à quelques détails près.
 */
function Tester({ profile, onSample }: { profile: ParserProfile; onSample: (s: string) => void }) {
  const result = useMemo(() => testProfile(profile), [profile]);
  const t = useT();
  return (
    <div className="form-row">
      <label>{t('settings.formats.test')}</label>
      <textarea
        className="input"
        rows={3}
        value={profile.sample}
        spellCheck={false}
        onChange={(e) => onSample(e.target.value)}
      />
      {result && (
        <div className="test-result">
          {result.ok ? (
            <span className="ok">{t('settings.formats.matched')}</span>
          ) : (
            <span className="ko">{t('settings.formats.notMatched')}</span>
          )}
          {result.fields.map(([name, value, custom]) => (
            <div key={`${name}-${custom}`}>
              <strong>{custom ? t('settings.formats.regexSuffix', { name }) : name}</strong> :{' '}
              {value || <em>{t('common.emptyValue')}</em>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const groupNames = (pattern: string) =>
  [...pattern.matchAll(/\(\?P?<([A-Za-z_]\w*)>/g)].map((m) => m[1]);

const jsRegex = (pattern: string) => new RegExp(pattern.replace(/\(\?P</g, '(?<'));

function checkRegex(pattern: string) {
  try {
    jsRegex(pattern);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Résultat du test : [colonne, valeur, colonne regex ?]. */
type TestField = [string, string, boolean];

function testProfile(profile: ParserProfile): { ok: boolean; fields: TestField[] } | null {
  if (profile.format !== 'regex' || !profile.sample) return null;
  try {
    const firstLine = profile.sample.split('\n')[0];
    const fields: TestField[] = [];
    let ok = true;
    if (profile.pattern.trim()) {
      const m = jsRegex(profile.pattern).exec(firstLine);
      ok = !!m;
      for (const name of groupNames(profile.pattern)) {
        fields.push([name, m?.groups?.[name] ?? '', false]);
      }
    }
    for (const c of profile.customColumns.filter((c) => c.name && c.pattern)) {
      const source =
        c.source === RAW_COLUMN
          ? profile.sample
          : (fields.find(([k]) => k === c.source)?.[1] ?? '');
      const m = jsRegex(c.pattern).exec(source);
      fields.push([c.name, m ? (m.groups?.value ?? m[1] ?? m[0]) : '', true]);
    }
    return { ok, fields };
  } catch {
    return null;
  }
}
