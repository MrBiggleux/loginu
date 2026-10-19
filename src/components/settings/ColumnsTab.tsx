import { useT } from '../../i18n';
import { columnLabel } from '../../lib/labels';
import { isColumnVisible, useSettings } from '../../store/settings';
import { tabTitle, useActiveTab } from '../../store/views';
import { Switch } from '../ui';

export function ColumnsTab() {
  const tab = useActiveTab();
  const settings = useSettings();
  const t = useT();

  if (!tab) {
    return <p className="hint">{t('settings.columns.noTab')}</p>;
  }

  return (
    <section className="section">
      <h3>{t('settings.columns.title', { title: tabTitle(tab, t) })}</h3>
      <p className="hint">{t('settings.columns.hint')}</p>
      {tab.columns.map((c) => (
        <div key={c.name} className="column-toggle">
          <Switch
            on={isColumnVisible(settings, c.name, c.kind)}
            onChange={(visible) => settings.setColumnVisible(c.name, visible)}
            label={c.name}
          />
          <span>{columnLabel(c.name, t)}</span>
          <span className="kind">{t(`settings.columns.kinds.${c.kind}`)}</span>
        </div>
      ))}
      <div className="form-actions">
        <button className="btn small" onClick={() => settings.set({ columnWidths: {} })}>
          {t('settings.columns.resetWidths')}
        </button>
      </div>
    </section>
  );
}
