// Spans OpenTelemetry dans la grille : colonnes affichées d'emblée et durée lisible.

/**
 * Propriétés des spans (voir `crates/loginu-ingest/src/otlp.rs`) affichées par défaut, juste
 * avant le message : ce qu'on regarde en premier dans une trace. Le service (nom du flux) et
 * le statut (repris par le niveau) restent à afficher depuis le menu des colonnes.
 */
export const SPAN_COLUMNS = ['kind', 'duration', 'http.response.status_code'];

/** Largeurs par défaut des colonnes de span. */
export const SPAN_WIDTHS: Record<string, number> = {
  service: 140,
  kind: 80,
  duration: 96,
  status: 70,
  'http.response.status_code': 76,
};

/** Durée en millisecondes → « 0,42 ms », « 182 ms », « 1,24 s », « 2 min 05 s ». */
export function formatDuration(text: string, locale: string): string | null {
  const ms = Number(text);
  if (!text || !Number.isFinite(ms)) return null;
  const number = (value: number, digits: number) =>
    value.toLocaleString(locale, { maximumFractionDigits: digits });
  if (ms < 1000) return `${number(ms, ms < 10 ? 2 : ms < 100 ? 1 : 0)} ms`;
  if (ms < 60_000) return `${number(ms / 1000, 2)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
}

/**
 * Part de la barre de durée (0 à 1), sur une échelle logarithmique : 1 ms → 0, 10 s → 1. Une
 * requête de 100 ms et une de 2 s restent toutes deux lisibles.
 */
export function durationRatio(ms: number): number {
  if (!(ms > 1)) return 0;
  return Math.min(1, Math.log10(ms) / 4);
}

/** Teinte de la durée : rapide, lente (≥ 500 ms) ou très lente (≥ 2 s). */
export function durationTone(ms: number): 'fast' | 'slow' | 'very-slow' {
  if (ms >= 2000) return 'very-slow';
  if (ms >= 500) return 'slow';
  return 'fast';
}
