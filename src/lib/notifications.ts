// Centre de notifications : historique des erreurs et des évènements de l'application
// (réception réseau, nouveaux flux, applications .NET, requêtes SQL). Fonctions pures,
// testées à part (`notifications.test.ts`).

import type { MessageKey, Translate } from '../i18n';
import { describeError } from '../i18n/errors';

export type NotificationKind = 'error' | 'warning' | 'info' | 'success';

/** D'où vient la notification (libellé et filtre du centre de notifications). */
export type NotificationSource = 'app' | 'ingest' | 'stream' | 'dotnet' | 'sql';

export interface AppNotification {
  id: string;
  /** Dernière occurrence (ms). */
  at: number;
  kind: NotificationKind;
  source: NotificationSource;
  /** Texte traduit à l'affichage (la langue peut changer entre-temps)… */
  text?: { key: MessageKey; params?: Record<string, string | number> };
  /** … ou erreur du moteur ou de JavaScript (voir `describeError`). */
  error?: unknown;
  /** Occurrences successives du même message, réunies. */
  count: number;
  read: boolean;
}

export type NewNotification = Omit<AppNotification, 'id' | 'at' | 'count' | 'read'>;

/** Notifications gardées au plus (les plus anciennes sont oubliées). */
export const MAX_NOTIFICATIONS = 200;

/** Une erreur JavaScript devient son message : l'historique est enregistré en JSON. */
export const storableError = (error: unknown): unknown =>
  error instanceof Error ? error.message : error;

/** Identité d'un message, pour réunir les répétitions. */
export const notificationKey = (n: Pick<AppNotification, 'kind' | 'source' | 'text' | 'error'>) =>
  JSON.stringify([n.kind, n.source, n.text ?? null, storableError(n.error) ?? null]);

/**
 * Ajoute une notification en tête de l'historique. Le même message que la plus récente
 * (erreur répétée à chaque relecture) incrémente son compteur au lieu de s'empiler.
 */
export function appendNotification(
  list: AppNotification[],
  entry: NewNotification,
  id: string,
  at: number,
  max = MAX_NOTIFICATIONS,
): AppNotification[] {
  const stored = { ...entry, error: storableError(entry.error) };
  const last = list[0];
  if (last && notificationKey(last) === notificationKey(stored)) {
    return [{ ...last, at, count: last.count + 1, read: false }, ...list.slice(1)];
  }
  return [{ ...stored, id, at, count: 1, read: false }, ...list].slice(0, max);
}

/** « à l'instant », « il y a 5 min », « il y a 2 h », puis la date. */
export function relativeTime(at: number, now: number, locale: string, justNow: string): string {
  const seconds = Math.round((now - at) / 1000);
  if (seconds < 45) return justNow;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  if (seconds < 3600) return format.format(-Math.round(seconds / 60), 'minute');
  if (seconds < 6 * 3600) return format.format(-Math.round(seconds / 3600), 'hour');
  const date = new Date(at);
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return sameDay
    ? date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

/** Nouveaux noms de `next` absents de `previous` (flux reçus, sessions lancées…). */
export const added = <T>(previous: T[], next: T[], key: (item: T) => string) => {
  const known = new Set(previous.map(key));
  return next.filter((item) => !known.has(key(item)));
};

/** Texte d'une notification, dans la langue courante. */
export const notificationText = (n: AppNotification, t: Translate) =>
  n.text ? t(n.text.key, n.text.params) : describeError(n.error, t);
