import { CircleCheck, Download, ExternalLink, Loader2, RotateCw, Sparkles } from 'lucide-react';
import { useLocale, useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import { formatBytes } from '../../lib/text';
import {
  downloadUpdate,
  installUpdate,
  openReleasePage,
  skipUpdate,
} from '../../lib/updateActions';
import {
  progressRatio,
  releaseDate,
  releaseUrl,
  RELEASES_URL,
  updateReleases,
} from '../../lib/updates';
import { useSettings } from '../../store/settings';
import { closeUpdateDialog, useUpdates } from '../../store/updates';
import { ReleaseCard } from '../help/ReleaseNotes';
import { Modal } from '../Modal';

/**
 * Mise à jour trouvée : versions, nouveautés de chaque version sautée (comme dans l'aide),
 * téléchargement avec son avancement, puis redémarrage pour l'installer. Un échec garde un
 * lien vers la page des versions, pour l'installer à la main.
 */
export function UpdateDialog() {
  const t = useT();
  const locale = useLocale();
  const language = useSettings((s) => s.language);
  const info = useUpdates((s) => s.info);
  const phase = useUpdates((s) => s.phase);
  const progress = useUpdates((s) => s.progress);
  const error = useUpdates((s) => s.error);
  if (!info) return null;

  const releases = updateReleases(info, language);
  const date = releaseDate(locale, info.date);
  const ratio = progressRatio(progress);
  const downloading = phase === 'downloading';
  const ready = phase === 'ready' || phase === 'installing';
  const installing = phase === 'installing';

  return (
    <Modal
      title={t('updates.dialogTitle')}
      icon={<Sparkles size={18} />}
      onClose={closeUpdateDialog}
      width={620}
      className="update-dialog"
      resizable="update"
      footer={
        <>
          {!ready && (
            <button
              type="button"
              className="btn ghost"
              disabled={downloading}
              onClick={() => skipUpdate(info.version)}
            >
              {t('updates.skip')}
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn" disabled={installing} onClick={closeUpdateDialog}>
            {t('updates.later')}
          </button>
          {ready ? (
            <button
              type="button"
              className="btn primary"
              disabled={installing}
              onClick={() => void installUpdate()}
            >
              {installing ? <Loader2 size={14} className="spin" /> : <RotateCw size={14} />}{' '}
              {t(installing ? 'updates.installing' : 'updates.install')}
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              disabled={downloading}
              onClick={() => void downloadUpdate()}
            >
              {downloading ? <Loader2 size={14} className="spin" /> : <Download size={14} />}{' '}
              {t(downloading ? 'updates.downloading' : 'updates.download')}
            </button>
          )}
        </>
      }
    >
      <div className="update-head">
        <div className="update-version">
          <strong>Loginu {info.version}</strong>
          <span className="hint">
            {t('updates.versions', { current: info.currentVersion, version: info.version })}
            {date && ` · ${t('updates.published', { date })}`}
          </span>
        </div>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => openReleasePage(releaseUrl(info.version))}
        >
          <ExternalLink size={13} /> {t('updates.releasePage')}
        </button>
      </div>
      <div className="update-notes release-notes" role="region" aria-label={t('updates.whatsNew')}>
        {releases.length ? (
          releases.map((release, i) => (
            <ReleaseCard key={release.version} release={release} index={i} />
          ))
        ) : (
          <p className="hint">{t('updates.noNotes')}</p>
        )}
      </div>
      {downloading && (
        <div className="update-progress">
          <div
            className={`progress${ratio === null ? ' indeterminate' : ''}`}
            role="progressbar"
            aria-valuenow={ratio === null ? undefined : Math.round(ratio * 100)}
          >
            <span style={ratio === null ? undefined : { width: `${Math.round(ratio * 100)}%` }} />
          </div>
          {progress && (
            <span className="hint">
              {progress.total
                ? t('updates.received', {
                    received: formatBytes(progress.received),
                    total: formatBytes(progress.total),
                  })
                : t('updates.receivedUnknown', { received: formatBytes(progress.received) })}
            </span>
          )}
        </div>
      )}
      {ready && (
        <div className="update-ready">
          <CircleCheck size={16} />
          <div>
            <div>{t('updates.verified')}</div>
            <div className="hint">{t('updates.restartNote')}</div>
          </div>
        </div>
      )}
      {error !== null && error !== undefined && !downloading && (
        <div className="update-error" role="alert">
          <span>{describeError(error, t)}</span>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => openReleasePage(RELEASES_URL)}
          >
            <ExternalLink size={13} /> {t('updates.allReleases')}
          </button>
        </div>
      )}
    </Modal>
  );
}
