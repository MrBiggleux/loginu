import { CircleHelp, FolderOpen, Globe, Moon, Settings, Sun } from 'lucide-react';
import { backend } from '../lib/backend';
import { useHelp } from '../store/help';
import { openFiles } from '../store/actions';
import { useOpenUrl } from '../store/openUrl';
import { useSettings } from '../store/settings';
import { useT } from '../i18n';
import { shortcutLabel } from '../lib/shortcuts';
import { PanelsMenu } from './dock/PanelsMenu';
import { NotificationCenter } from './NotificationCenter';
import { UpdateBadge } from './updates/UpdateBadge';
import { TabStrip } from './TabStrip';
import { WorkspaceMenu } from './WorkspaceMenu';

export function TitleBar({
  isDark,
  onOpenSettings,
}: {
  isDark: boolean;
  onOpenSettings: () => void;
}) {
  const theme = useSettings((s) => s.theme);
  const t = useT();

  return (
    <header className="titlebar">
      <div className="brand">
        <img src="/loginu.svg" alt="" />
        Loginu
      </div>
      <TabStrip />
      <div className="actions">
        <WorkspaceMenu />
        <button
          className="btn primary"
          onClick={() => openFiles()}
          title={t('titlebar.openHint', { shortcut: shortcutLabel('open', t) })}
        >
          <FolderOpen size={15} /> {t('titlebar.open')}
        </button>
        {backend.kind !== 'server' && (
          <button
            className="icon-btn"
            data-tip={t('titlebar.openUrl', { shortcut: shortcutLabel('openUrl', t) })}
            aria-label={t('openUrl.title')}
            onClick={() => useOpenUrl.getState().show()}
          >
            <Globe size={16} />
          </button>
        )}
        <PanelsMenu />
        <button
          className="icon-btn"
          title={t('titlebar.theme', { theme: t(`settings.theme.${theme}`) })}
          onClick={() => useSettings.getState().set({ theme: isDark ? 'light' : 'dark' })}
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button
          className="icon-btn"
          title={t('titlebar.help')}
          onClick={() => useHelp.getState().show()}
        >
          <CircleHelp size={16} />
        </button>
        <UpdateBadge />
        <NotificationCenter />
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
