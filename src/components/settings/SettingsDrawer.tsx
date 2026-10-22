import { X } from 'lucide-react';
import { useEffect } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { AppearanceTab } from './AppearanceTab';
import { ColumnsTab } from './ColumnsTab';
import { FormatsTab } from './FormatsTab';
import { NetworkTab } from './NetworkTab';
import { RulesTab } from './RulesTab';
import { SqlTab } from './SqlTab';
import { useSettingsDrawer, type SettingsTabId } from '../../store/settingsDrawer';

const TABS: { id: SettingsTabId; label: MessageKey; Component: () => React.JSX.Element }[] = [
  { id: 'appearance', label: 'settings.tabs.appearance', Component: AppearanceTab },
  { id: 'rules', label: 'settings.tabs.rules', Component: RulesTab },
  { id: 'formats', label: 'settings.tabs.formats', Component: FormatsTab },
  { id: 'columns', label: 'settings.tabs.columns', Component: ColumnsTab },
  { id: 'network', label: 'ingest.tab', Component: NetworkTab },
  { id: 'sql', label: 'settings.tabs.sql', Component: SqlTab },
];

export function SettingsDrawer({ onClose }: { onClose: () => void }) {
  const active = useSettingsDrawer((s) => s.tab);
  const setActive = useSettingsDrawer((s) => s.setTab);
  const { Component } = TABS.find((tab) => tab.id === active) ?? TABS[0];
  const t = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={t('settings.title')}>
        <div className="drawer-head">
          <h2>{t('settings.title')}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        <nav className="drawer-tabs">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              className={`drawer-tab${tab.id === active ? ' active' : ''}`}
              onClick={() => setActive(tab.id)}
            >
              {t(tab.label)}
            </button>
          ))}
        </nav>
        <div className="drawer-body">
          <Component />
        </div>
      </aside>
    </>
  );
}
