// Spans OpenTelemetry dans la grille : colonnes affichées d'emblée et durée lisible.

// Fonctions pures du kit du Bestiaire (`@bestiaire/log-render`, testées là-bas).
export {
  durationRatio,
  durationTone,
  formatSpanDuration as formatDuration,
  SPAN_COLUMNS,
  SPAN_WIDTHS,
} from '@bestiaire/log-render';
