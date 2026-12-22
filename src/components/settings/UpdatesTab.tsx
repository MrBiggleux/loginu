import { CircleCheck, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import { backend } from '../../lib/backend';
import { APP_VERSION } from '../../lib/releaseNotes';
import { checkForUpdates, openReleasePage } from '../../lib/updateActions';
import { RELEASES_URL } from '../../lib/updates';
import { useSettings } from '../../store/settings';
import { showUpdateDialog, useUpdates } from '../../store/updates';
import { Setting, Switch } from '../ui';

/**
 * Réglages › Mises à jour : version installée, recherche automatique, recherche à la demande
 * et son résultat ; message du poste quand elles sont désactivées (`LOGINU_UPDATES=off`) ou
 * dans le navigateur (serveur Loginu).
 */
export function UpdatesTab() {
  const t = useT();
  const auto = useSettings((s) => s.updateCheck);
  const status = useUpdates((s) => s.status);
  const phase = useUpdates((s) => s.phase);
  const version = useUpdates((s) => s.info?.version);
  const error = useUpdates((s) => s.error);

  const checking = phase === 'checking';
  const found = version && ['available', 'downloading', 'ready', 'installing'].includes(phase);
  const unavailable = status !== null && !status.allowed;

  return (
    <section className="section update-settings">
      <h3>{t('updates.settingsTitle')}</h3>
      <p className="hint">{t('updates.installed', { version: APP_VERSION })}</p>
      {unavailable ? (
        <p className="hint">
          {t(backend.kind === 'server' ? 'updates.server' : 'updates.disabled')}
        </p>
      ) : (
        <>
          <Setting title={t('updates.check')} desc={t('updates.checkDesc')}>
            <Switch
              on={auto}
              onChange={(updateCheck) => useSettings.getState().set({ updateCheck })}
            />
          </Setting>
          <div className="update-settings-row">
            <button
              type="button"
              className="btn"
              disabled={checking || phase === 'downloading' || phase === 'installing'}
              onClick={() => void checkForUpdates(true)}
            >
              {checking ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}{' '}
              {t(checking ? 'updates.checking' : 'updates.checkNow')}
            </button>
            {phase === 'upToDate' && (
              <span className="update-settings-state ok">
                <CircleCheck size={14} /> {t('updates.upToDate')}
              </span>
            )}
            {found && (
              <span className="update-settings-state">
                {t('updates.available', { version })}{' '}
                <button type="button" className="btn ghost small" onClick={showUpdateDialog}>
                  {t('updates.show')}
                </button>
              </span>
            )}
            {phase === 'failed' && error !== null && (
              <span className="update-settings-state error">{describeError(error, t)}</span>
            )}
          </div>
        </>
      )}
      <div className="update-settings-row">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => openReleasePage(RELEASES_URL)}
        >
          <ExternalLink size={13} /> {t('updates.allReleases')}
        </button>
      </div>
    </section>
  );
}
