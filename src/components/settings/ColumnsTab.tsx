import { RotateCcw, Waypoints, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../i18n';
import { canCorrelate, correlationMatch, toggleCorrelation } from '../../lib/correlation';
import { columnLabel } from '../../lib/labels';
import { DEFAULT_CORRELATION_COLUMNS, isColumnVisible, useSettings } from '../../store/settings';
import { tabTitle, useActiveTab } from '../../store/views';
import { Switch } from '../ui';

export function ColumnsTab() {
  const tab = useActiveTab();
  const t = useT();

  return (
    <>
      {tab ? <VisibleColumns /> : <p className="hint">{t('settings.columns.noTab')}</p>}
      <CorrelationColumns />
    </>
  );
}

function VisibleColumns() {
  const tab = useActiveTab()!;
  const settings = useSettings();
  const t = useT();

  return (
    <section className="section">
      <h3>{t('settings.columns.title', { title: tabTitle(tab, t) })}</h3>
      <p className="hint">{t('settings.columns.hint')}</p>
      {tab.columns.map((c) => {
        const match = correlationMatch(c.name, settings.correlationColumns);
        return (
          <div key={c.name} className="column-toggle">
            <Switch
              on={isColumnVisible(settings, c.name, c.kind)}
              onChange={(visible) => settings.setColumnVisible(c.name, visible)}
              label={c.name}
            />
            <span>{columnLabel(c.name, t)}</span>
            <span className="kind">{t(`settings.columns.kinds.${c.kind}`)}</span>
            {canCorrelate(c.name) && (
              <button
                className={`correlation-toggle${match ? ' on' : ''}`}
                aria-pressed={!!match}
                data-tip={
                  match && match !== c.name
                    ? t('settings.columns.correlationVia', { name: match })
                    : t('settings.columns.correlationHint')
                }
                onClick={() =>
                  settings.set({
                    correlationColumns: toggleCorrelation(c.name, settings.correlationColumns),
                  })
                }
              >
                <Waypoints size={12} />
                {t('settings.columns.correlation')}
              </button>
            )}
          </div>
        );
      })}
      <div className="form-actions">
        <button className="btn small" onClick={() => settings.set({ columnWidths: {} })}>
          {t('settings.columns.resetWidths')}
        </button>
        {settings.columnOrder.length > 0 && (
          <button className="btn small" onClick={() => settings.setColumnOrder([])}>
            {t('columns.resetOrder')}
          </button>
        )}
      </div>
    </section>
  );
}

/** Colonnes de corrélation équivalentes : une puce par nom, ajout par Entrée. */
function CorrelationColumns() {
  const names = useSettings((s) => s.correlationColumns);
  const set = useSettings((s) => s.set);
  const [draft, setDraft] = useState('');
  const t = useT();
  const add = () => {
    const name = draft.trim();
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) {
      set({ correlationColumns: [...names, name] });
    }
    setDraft('');
  };

  return (
    <section className="section">
      <h3>{t('settings.correlation.title')}</h3>
      <p className="hint">{t('settings.correlation.hint')}</p>
      <div className="name-chips">
        {names.map((name) => (
          <span key={name} className="chip on">
            {name}
            <button
              className="remove"
              aria-label={t('common.remove')}
              onClick={() => set({ correlationColumns: names.filter((n) => n !== name) })}
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          className="input small"
          placeholder={t('settings.correlation.add')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          onBlur={add}
          spellCheck={false}
        />
      </div>
      <div className="form-actions">
        <button
          className="btn small"
          onClick={() => set({ correlationColumns: DEFAULT_CORRELATION_COLUMNS })}
        >
          <RotateCcw size={13} /> {t('settings.correlation.reset')}
        </button>
      </div>
    </section>
  );
}
