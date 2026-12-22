import {
  CircleArrowDown,
  Columns3,
  Database,
  Highlighter,
  Palette,
  RadioTower,
  Regex,
  Settings,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useT, type MessageKey } from '../../i18n';
import { useSettingsDialog, type SettingsTabId } from '../../store/settingsDialog';
import { Modal } from '../Modal';
import { AiTab } from './AiTab';
import { AppearanceTab } from './AppearanceTab';
import { ColumnsTab } from './ColumnsTab';
import { FormatsTab } from './FormatsTab';
import { NetworkTab } from './NetworkTab';
import { RulesTab } from './RulesTab';
import { SqlTab } from './SqlTab';
import { UpdatesTab } from './UpdatesTab';

interface Section {
  id: SettingsTabId;
  label: MessageKey;
  icon: LucideIcon;
  Component: () => React.JSX.Element;
}

/** Sections des Réglages, par groupes (séparés dans la navigation), comme dans Gitsune. */
const GROUPS: Section[][] = [
  [
    {
      id: 'appearance',
      label: 'settings.tabs.appearance',
      icon: Palette,
      Component: AppearanceTab,
    },
    { id: 'rules', label: 'settings.tabs.rules', icon: Highlighter, Component: RulesTab },
    { id: 'columns', label: 'settings.tabs.columns', icon: Columns3, Component: ColumnsTab },
  ],
  [
    { id: 'formats', label: 'settings.tabs.formats', icon: Regex, Component: FormatsTab },
    { id: 'network', label: 'ingest.tab', icon: RadioTower, Component: NetworkTab },
    { id: 'sql', label: 'settings.tabs.sql', icon: Database, Component: SqlTab },
  ],
  [
    { id: 'ai', label: 'settings.tabs.ai', icon: Sparkles, Component: AiTab },
    {
      id: 'updates',
      label: 'settings.tabs.updates',
      icon: CircleArrowDown,
      Component: UpdatesTab,
    },
  ],
];
const SECTIONS = GROUPS.flat();

/**
 * Réglages, dans une fenêtre modale redimensionnable (taille mémorisée), avec la navigation
 * des sections à gauche : même présentation que les autres applications de la suite.
 */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const active = useSettingsDialog((s) => s.tab);
  const setActive = useSettingsDialog((s) => s.setTab);
  const { Component } = SECTIONS.find((s) => s.id === active) ?? SECTIONS[0];
  const t = useT();

  return (
    <Modal
      title={t('settings.title')}
      icon={<Settings size={18} />}
      width={900}
      className="settings-dialog"
      resizable="settings"
      onClose={onClose}
    >
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.title')}>
          {GROUPS.map((group, gi) => (
            <div key={gi} className="settings-nav-group" role="group">
              {gi > 0 && <span className="settings-nav-separator" aria-hidden />}
              {group.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`settings-nav-item${id === active ? ' active' : ''}`}
                  aria-current={id === active ? 'page' : undefined}
                  onClick={() => setActive(id)}
                >
                  <Icon size={16} />
                  <span>{t(label)}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        {/* Astuce React : `key` remonte la section à chaque changement (défilement en haut). */}
        <div className="settings-content" key={active}>
          <Component />
        </div>
      </div>
    </Modal>
  );
}
