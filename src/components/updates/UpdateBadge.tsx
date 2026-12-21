import { CircleArrowDown, RotateCw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '../../i18n';
import { progressRatio, updateNotice } from '../../lib/updates';
import { showUpdateDialog, useUpdates } from '../../store/updates';

/**
 * Pastille de la barre de titre, à côté de la cloche : nouvelle version disponible, en cours
 * de téléchargement (pourcentage) ou prête à installer. Un clic ouvre la fenêtre de mise à jour.
 */
export function UpdateBadge() {
  const t = useT();
  // Astuce React : un sélecteur qui renvoie une valeur simple (texte, nombre) ne provoque de
  // rendu que lorsque cette valeur change, pas à chaque morceau téléchargé.
  const notice = useUpdates((s) => updateNotice(s.phase, s.info, s.skipped));
  const version = useUpdates((s) => s.info?.version ?? '');
  const percent = useUpdates((s) => {
    const ratio = progressRatio(s.progress);
    return ratio === null ? null : Math.round(ratio * 100);
  });

  const tip =
    notice === 'ready'
      ? t('updates.badgeReady', { version })
      : notice === 'downloading'
        ? t('updates.badgeDownloading', { version })
        : t('updates.badgeAvailable', { version });

  return (
    // Astuce React : `AnimatePresence` garde l'élément le temps de son animation de sortie,
    // alors que React l'aurait retiré aussitôt.
    <AnimatePresence>
      {notice !== 'none' && (
        <motion.button
          type="button"
          className={`update-badge ${notice}`}
          data-tip={tip}
          aria-label={tip}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.6 }}
          transition={{ type: 'spring', stiffness: 420, damping: 26 }}
          onClick={showUpdateDialog}
        >
          {notice === 'ready' ? <RotateCw size={13} /> : <CircleArrowDown size={13} />}
          <span>{notice === 'downloading' && percent !== null ? `${percent} %` : version}</span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}
