import { useLocale, useT } from '../i18n';
import { backend } from '../lib/backend';
import { formatBytes } from '../lib/text';
import { useSettings } from '../store/settings';
import type { ViewTab } from '../store/views';

export function StatusBar({ tab }: { tab: ViewTab }) {
  const pollInterval = useSettings((s) => s.pollInterval);
  const t = useT();
  const locale = useLocale();
  const first = tab.sources[0];
  return (
    <footer className="statusbar">
      <span className={`pulse${tab.live ? '' : ' paused'}`}>
        <span className="dot" />
        {tab.live ? t('status.live', { ms: pollInterval }) : t('status.paused')}
      </span>
      <span>
        {t('common.lines', { count: tab.stats.lines })} · {formatBytes(tab.stats.size)}
      </span>
      <span>
        {t('status.updatedAt', { time: new Date(tab.updatedAt).toLocaleTimeString(locale) })}
      </span>
      {tab.sources.length === 1 && first && <span className="path">{first.path}</span>}
      {tab.sources.length > 1 && <span>{t('status.merged', { count: tab.sources.length })}</span>}
      <div className="spacer" />
      {backend.kind === 'demo' && <span>{t('status.demo')}</span>}
    </footer>
  );
}
