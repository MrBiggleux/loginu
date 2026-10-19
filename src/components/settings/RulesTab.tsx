import {
  ArrowDown,
  ArrowUp,
  Bold,
  ChevronDown,
  ChevronRight,
  EyeOff,
  Italic,
  Plus,
  Strikethrough,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { styleToCss, type FormatRule, type RuleOp, type RuleStyle } from '../../lib/rules';
import { uid } from '../../lib/text';
import { RAW_COLUMN } from '../../lib/types';
import { useSettings } from '../../store/settings';
import { useT, type MessageKey } from '../../i18n';
import { ruleLabel } from '../../lib/presets';
import { useActiveTab } from '../../store/views';
import { Segmented, Switch } from '../ui';

const OPS: RuleOp[] = [
  'equals',
  'contains',
  'notContains',
  'startsWith',
  'matches',
  'greaterThan',
  'lessThan',
];

const COLOR_FIELDS: { key: 'color' | 'background' | 'accent'; label: MessageKey }[] = [
  { key: 'color', label: 'settings.rules.textColor' },
  { key: 'background', label: 'settings.rules.background' },
  { key: 'accent', label: 'settings.rules.accent' },
];

export function RulesTab() {
  const rules = useSettings((s) => s.rules);
  const setRules = useSettings((s) => s.setRules);
  const t = useT();

  const move = (index: number, delta: number) => {
    const next = [...rules];
    const [rule] = next.splice(index, 1);
    next.splice(index + delta, 0, rule);
    setRules(next);
  };

  const add = () =>
    setRules([
      ...rules,
      {
        id: uid(),
        name: t('settings.rules.newRule'),
        enabled: true,
        column: RAW_COLUMN,
        op: 'contains',
        value: '',
        caseSensitive: false,
        target: 'row',
        style: { background: '#3b82f6', accent: '#3b82f6' },
      },
    ]);

  return (
    <section className="section">
      <h3>{t('settings.rules.title')}</h3>
      <p className="hint">{t('settings.rules.hint')}</p>
      {rules.map((rule, i) => (
        <RuleCard
          key={rule.id}
          rule={rule}
          first={i === 0}
          last={i === rules.length - 1}
          onMove={(d) => move(i, d)}
        />
      ))}
      <button className="btn" onClick={add}>
        <Plus size={14} /> {t('settings.rules.add')}
      </button>
    </section>
  );
}

interface CardProps {
  rule: FormatRule;
  first: boolean;
  last: boolean;
  onMove: (delta: number) => void;
}

function RuleCard({ rule, first, last, onMove }: CardProps) {
  const [open, setOpen] = useState(false);
  const { updateRule, setRules, rules } = useSettings.getState();
  const tab = useActiveTab();
  const t = useT();
  const update = (patch: Partial<FormatRule>) => updateRule(rule.id, patch);
  const updateStyle = (patch: Partial<RuleStyle>) => update({ style: { ...rule.style, ...patch } });
  const invalid = rule.op === 'matches' && !isValidRegex(rule.value);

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
        <Switch
          on={rule.enabled}
          onChange={(enabled) => update({ enabled })}
          label={t('settings.rules.enable')}
        />
        <span className="name" onClick={() => setOpen(!open)}>
          {ruleLabel(rule, t)}
        </span>
        <div
          className="preview-row"
          style={{ ...styleToCss(rule.style), width: 150 } as React.CSSProperties}
        >
          {t('settings.rules.preview')}
        </div>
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
          onClick={() => setRules(rules.filter((r) => r.id !== rule.id))}
          aria-label={t('common.delete')}
        >
          <Trash2 size={13} />
        </button>
      </div>
      {open && (
        <div className="card-body">
          <div className="form-row" style={{ marginTop: 10 }}>
            <label>{t('common.name')}</label>
            <input
              className="input"
              value={ruleLabel(rule, t)}
              onChange={(e) => update({ name: e.target.value })}
            />
          </div>
          <div className="grid-3">
            <div className="form-row">
              <label>{t('common.column')}</label>
              <input
                className="input mono"
                list={`columns-${rule.id}`}
                value={rule.column}
                onChange={(e) => update({ column: e.target.value })}
              />
              <datalist id={`columns-${rule.id}`}>
                <option value={RAW_COLUMN}>{t('columns.raw')}</option>
                {tab?.columns.map((c) => (
                  <option key={c.name} value={c.name} />
                ))}
              </datalist>
            </div>
            <div className="form-row">
              <label>{t('common.condition')}</label>
              <select
                className="select"
                value={rule.op}
                onChange={(e) => update({ op: e.target.value as RuleOp })}
              >
                {OPS.map((op) => (
                  <option key={op} value={op}>
                    {t(`settings.rules.ops.${op}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-row">
              <label>{t('common.value')}</label>
              <input
                className={`input mono${invalid ? ' invalid' : ''}`}
                value={rule.value}
                onChange={(e) => update({ value: e.target.value })}
              />
            </div>
          </div>
          <div className="form-row">
            <label>{t('settings.rules.applyTo')}</label>
            <div className="form-inline">
              <Segmented<'row' | 'cell'>
                value={rule.target}
                onChange={(target) => update({ target })}
                options={[
                  { value: 'row', label: t('settings.rules.row') },
                  { value: 'cell', label: t('settings.rules.cell') },
                ]}
              />
              <label className="form-inline field-label">
                <input
                  type="checkbox"
                  checked={rule.caseSensitive}
                  onChange={(e) => update({ caseSensitive: e.target.checked })}
                />
                {t('common.caseSensitive')}
              </label>
            </div>
          </div>
          <div className="form-row">
            <label>{t('settings.rules.style')}</label>
            <div className="style-toggles">
              {COLOR_FIELDS.map(({ key, label }) => (
                <label key={key} className="form-inline field-label" style={{ marginRight: 8 }}>
                  <input
                    type="checkbox"
                    checked={!!rule.style[key]}
                    onChange={(e) =>
                      updateStyle({ [key]: e.target.checked ? '#3b82f6' : undefined })
                    }
                  />
                  {t(label)}
                  {rule.style[key] && (
                    <input
                      type="color"
                      value={rule.style[key]}
                      onChange={(e) => updateStyle({ [key]: e.target.value })}
                    />
                  )}
                </label>
              ))}
              <StyleToggle
                on={!!rule.style.bold}
                onClick={() => updateStyle({ bold: !rule.style.bold })}
                title={t('settings.rules.bold')}
              >
                <Bold size={14} />
              </StyleToggle>
              <StyleToggle
                on={!!rule.style.italic}
                onClick={() => updateStyle({ italic: !rule.style.italic })}
                title={t('settings.rules.italic')}
              >
                <Italic size={14} />
              </StyleToggle>
              <StyleToggle
                on={!!rule.style.strike}
                onClick={() => updateStyle({ strike: !rule.style.strike })}
                title={t('settings.rules.strike')}
              >
                <Strikethrough size={14} />
              </StyleToggle>
              <StyleToggle
                on={!!rule.style.dim}
                onClick={() => updateStyle({ dim: !rule.style.dim })}
                title={t('settings.rules.dim')}
              >
                <EyeOff size={14} />
              </StyleToggle>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StyleToggle(props: {
  on: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      className={`icon-btn small${props.on ? ' active' : ''}`}
      onClick={props.onClick}
      title={props.title}
    >
      {props.children}
    </button>
  );
}

function isValidRegex(pattern: string) {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}
