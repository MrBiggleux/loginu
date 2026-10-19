import { FolderOpen, Moon, Plus, Settings, Sun, X } from 'lucide-react';
import { useState } from 'react';
import { openFiles } from '../store/actions';
import { useSettings } from '../store/settings';
import { useT } from '../i18n';
import { shortcutLabel } from '../lib/shortcuts';
import { tabTitle, useViews, type ViewTab } from '../store/views';

export function TitleBar({
  isDark,
  onOpenSettings,
}: {
  isDark: boolean;
  onOpenSettings: () => void;
}) {
  const tabs = useViews((s) => s.tabs);
  const activeId = useViews((s) => s.activeId);
  const theme = useSettings((s) => s.theme);
  const t = useT();

  return (
    <header className="titlebar">
      <div className="brand">
        <img src="/loggy.svg" alt="" />
        Loggy
      </div>
      <nav className="tabs">
        {tabs.map((tab) => (
          <Tab key={tab.id} tab={tab} active={tab.id === activeId} />
        ))}
        <button
          className="icon-btn small new-tab"
          title={t('titlebar.newTab', { shortcut: shortcutLabel('newTab', t) })}
          onClick={() => useViews.getState().newTab()}
        >
          <Plus size={15} />
        </button>
      </nav>
      <div className="actions">
        <button
          className="btn primary"
          onClick={() => openFiles()}
          title={t('titlebar.openHint', { shortcut: shortcutLabel('open', t) })}
        >
          <FolderOpen size={15} /> {t('titlebar.open')}
        </button>
        <button
          className="icon-btn"
          title={t('titlebar.theme', { theme: t(`settings.theme.${theme}`) })}
          onClick={() => useSettings.getState().set({ theme: isDark ? 'light' : 'dark' })}
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button
          className="icon-btn"
          title={t('titlebar.settings', { shortcut: shortcutLabel('settings', t) })}
          onClick={onOpenSettings}
        >
          <Settings size={16} />
        </button>
      </div>
    </header>
  );
}

/** Un onglet : clic pour l'activer, double-clic pour le renommer, clic molette pour le fermer. */
function Tab({ tab, active }: { tab: ViewTab; active: boolean }) {
  const { activate, closeTab, rename } = useViews.getState();
  const [editing, setEditing] = useState(false);
  const t = useT();
  const title = tabTitle(tab, t);

  return (
    <div
      className={`tab${active ? ' active' : ''}`}
      onClick={() => activate(tab.id)}
      onDoubleClick={() => setEditing(true)}
      onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
      title={
        tab.sources.length ? tab.sources.map((s) => s.path).join('\n') : t('titlebar.renameHint')
      }
    >
      <span className={`dot live${tab.live && tab.sources.length ? '' : ' paused'}`} />
      {editing ? (
        <input
          className="tab-input"
          autoFocus
          defaultValue={title}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            rename(tab.id, e.target.value);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setEditing(false);
          }}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <span className="name">{title}</span>
      )}
      <button
        className="icon-btn small"
        onClick={(e) => {
          e.stopPropagation();
          void closeTab(tab.id);
        }}
        aria-label={t('titlebar.closeTab')}
      >
        <X size={13} />
      </button>
    </div>
  );
}
