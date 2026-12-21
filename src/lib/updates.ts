// Mises à jour automatiques, logique pure (testée à part, `updates.test.ts`) : moments des
// vérifications, avancement, pastille de la barre de titre, notes de la version annoncée.
// Moteur : `src-tauri/src/updates.rs` ; actions : `lib/updateActions.ts` ; état :
// `store/updates.ts`. Repris de Datanuki.
import { compareVersions, parseChangelog, releasesIn, type Release } from './releaseNotes';
import type { AppUpdateInfo, AppUpdateProgress } from './types';

/** Page des versions publiées (téléchargement manuel, notes). */
export const RELEASES_URL = 'https://github.com/MrBiggleux/loginu/releases';

/** Page d'une version (tag `v0.5.0`). */
export const releaseUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;

/** Première vérification après le lancement : l'application d'abord, le réseau ensuite. */
export const FIRST_CHECK_MS = 15_000;
/** Vérifications suivantes, application restée ouverte. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** Intervalle auquel l'échéance est comparée à l'horloge. */
export const TICK_MS = 30 * 60 * 1000;

/**
 * Étapes d'une mise à jour : `checking` (recherche), `upToDate`, `available` (release plus
 * récente), `downloading`, `ready` (paquet téléchargé et vérifié), `installing`, `failed`.
 */
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'upToDate'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'failed';

/** Étapes pendant lesquelles aucune autre action ne doit partir. */
export const isBusy = (phase: UpdatePhase) =>
  phase === 'checking' || phase === 'downloading' || phase === 'installing';

/** Vérification automatique due : jamais faite, ou faite il y a plus de `CHECK_EVERY_MS`. */
export function checkDue(last: number | null, now: number): boolean {
  return last === null || now - last >= CHECK_EVERY_MS;
}

/** Part téléchargée entre 0 et 1 ; `null` : taille inconnue (barre indéterminée). */
export function progressRatio(progress: AppUpdateProgress | null): number | null {
  if (!progress?.total) return null;
  return Math.min(1, Math.max(0, progress.received / progress.total));
}

/** Pastille de la barre de titre. */
export type UpdateNotice = 'none' | 'available' | 'downloading' | 'ready';

/**
 * Pastille à montrer : une version ignorée par l'utilisateur ne s'annonce plus, sauf une fois
 * le téléchargement lancé (il l'a donc voulue).
 */
export function updateNotice(
  phase: UpdatePhase,
  info: AppUpdateInfo | null,
  skipped: string | null,
): UpdateNotice {
  if (!info) return 'none';
  if (phase === 'downloading') return 'downloading';
  if (phase === 'ready' || phase === 'installing') return 'ready';
  if (phase === 'available' && info.version !== skipped) return 'available';
  return 'none';
}

/**
 * Date de publication lisible (`latest.json` : RFC 3339) ; texte vide si elle est absente ou
 * illisible.
 */
export function releaseDate(locale: string, date: string | null): string {
  if (!date) return '';
  const value = new Date(date);
  return Number.isNaN(value.getTime())
    ? ''
    : value.toLocaleDateString(locale, { dateStyle: 'long' });
}

/**
 * Notes à montrer pour une mise à jour : les versions publiées depuis la version en cours
 * (exclue) jusqu'à la version annoncée (incluse), la plus récente d'abord, chacune dans la
 * langue de l'interface si sa traduction existe (`untranslated` sinon), comme les notes de
 * l'aide. Sans changelog lisible au tag de la release : le texte de la release, présenté
 * comme une seule version.
 */
export function updateReleases(info: AppUpdateInfo, language: string): Release[] {
  const between = (list: Release[]) =>
    list.filter(
      (r) =>
        compareVersions(r.version, info.currentVersion) > 0 &&
        compareVersions(r.version, info.version) <= 0,
    );
  if (info.changelog) {
    const translated = info.translation
      ? { [language]: parseChangelog(info.translation, language === 'fr' ? ' : ' : ': ') }
      : {};
    const releases = between(releasesIn(language, parseChangelog(info.changelog), translated));
    if (releases.length) return releases;
  }
  if (!info.notes) return [];
  const body = parseChangelog(`## ${info.version}\n\n${info.notes}`);
  return body.map((release) => ({ ...release, date: null, untranslated: language !== 'en' }));
}
