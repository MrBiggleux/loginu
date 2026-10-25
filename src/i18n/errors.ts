import type { MessageKey, Translate } from './index';

/** Erreur structurée renvoyée par le moteur (voir crates/loginu-core/src/error.rs). */
export interface EngineError {
  code: string;
  subject?: string;
  detail?: string;
}

export const isEngineError = (error: unknown): error is EngineError =>
  typeof error === 'object' && error !== null && typeof (error as EngineError).code === 'string';

/** Message lisible dans la langue courante, pour une erreur du moteur ou de JavaScript. */
export function describeError(error: unknown, t: Translate): string {
  if (isEngineError(error)) {
    const message = t(`errors.${error.code}` as MessageKey, { subject: error.subject ?? '' });
    const known = !message.startsWith('errors.');
    const text = known ? message : t('errors.unknown');
    return error.detail ? t('errors.withDetail', { message: text, detail: error.detail }) : text;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
