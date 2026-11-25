// Nombres, tailles et durées dans la langue courante : fonctions du kit du Bestiaire
// (`@bestiaire/log-render`) avec les unités traduites de Loginu (les composants qui les
// affichent sont redessinés au changement de langue, car ils utilisent `useT`).

import * as kit from '@bestiaire/log-render';
import { currentLocale, t } from '../i18n';

export { splitHighlights, type Segment } from '@bestiaire/log-render';

export const formatCount = (n: number) => kit.formatCount(n, currentLocale());

export const formatBytes = (bytes: number) =>
  kit.formatBytes(bytes, t('common.bytes').split(','), currentLocale());

/** Durée lisible, avec ses deux plus grandes unités : « 3 h 12 min », « 42 s ». */
export const formatDuration = (ms: number) =>
  kit.formatDuration(ms, t('common.durationUnits').split(','), currentLocale());

/**
 * Décalage signé entre deux évènements : « +350 ms », « −2,4 s », « +3 min 5 s »
 * (au-delà d'une minute, comme `formatDuration`).
 */
export const formatOffset = (ms: number, locale = currentLocale()) =>
  kit.formatOffset(ms, locale, t('common.durationUnits').split(','));

/** Part d'un total, en pourcentage : « 12,5 % ». */
export const formatPercent = (part: number, total: number) =>
  kit.formatPercent(part, total, currentLocale());

export const uid = () => Math.random().toString(36).slice(2, 10);
