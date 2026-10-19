import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { backend } from '../lib/backend';
import { formatBytes } from '../lib/text';
import type { Progress } from '../lib/types';
import { useViews } from '../store/views';

const POLL_MS = 150;

/**
 * Ouverture longue (fichiers, dossiers, espace de travail) : barre fine en haut de la
 * fenêtre et carte avec l'opération, le fichier en cours de lecture et l'avancement en
 * octets. Rien ne s'affiche pour une ouverture rapide (apparition différée en CSS).
 */
export function BusyIndicator() {
  const busy = useViews((s) => s.busy);
  const label = useViews((s) => s.busyLabel);
  const [progress, setProgress] = useState<Progress | null>(null);
  const t = useT();

  // Astuce React : l'intervalle n'existe que pendant l'opération ; la fonction de
  // nettoyage l'arrête dès que `busy` repasse à faux (ou au démontage).
  useEffect(() => {
    if (!busy) return;
    let cancelled = false;
    const poll = () =>
      backend
        .progress()
        .then((p) => !cancelled && setProgress(p))
        .catch(() => undefined);
    void poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      setProgress(null);
    };
  }, [busy]);

  if (!busy) return null;
  const known = !!progress?.active && progress.total > 0;
  const ratio = known ? Math.min(1, progress.done / progress.total) : 0;
  // Tout est lu : reste le tri chronologique et l'indexation des colonnes.
  const finishing = known && ratio >= 1;
  const detail = !known
    ? ''
    : finishing
      ? t('progress.finishing')
      : progress.current
        ? t('progress.reading', { name: progress.current })
        : '';

  return (
    <>
      <div className={`busy-bar${known ? ' determinate' : ''}`}>
        {known && <span style={{ transform: `scaleX(${ratio})` }} />}
      </div>
      <div className="busy-card" role="status" aria-live="polite">
        <span className="spinner" aria-hidden />
        <div className="text">
          <span className="label">{label ?? t('common.loading')}</span>
          {detail && <span className="detail">{detail}</span>}
          <div className={`progress${known && !finishing ? '' : ' indeterminate'}`}>
            <span style={known && !finishing ? { width: `${ratio * 100}%` } : undefined} />
          </div>
          {known && (
            <span className="size">
              {t('progress.size', {
                done: formatBytes(progress.done),
                total: formatBytes(progress.total),
              })}
              <span className="percent">{Math.round(ratio * 100)} %</span>
            </span>
          )}
        </div>
      </div>
    </>
  );
}
