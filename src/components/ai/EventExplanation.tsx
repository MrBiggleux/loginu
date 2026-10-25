import { Loader2, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import { useT } from '../../i18n';
import type { EntryDetail } from '../../lib/types';
import {
  dismissExplanation,
  explainEvent,
  explanationKey,
  stopExplanation,
  useExplanations,
} from '../../store/ai';
import { useAiEnabled } from '../../store/assist';
import type { ViewTab } from '../../store/views';
import { AiAnswer } from './AiAnswer';

/** Bouton « Expliquer » de l'en-tête du panneau Détail (rien si les fonctions IA sont éteintes). */
export function ExplainButton({ tab, detail }: { tab: ViewTab; detail: EntryDetail }) {
  const t = useT();
  const enabled = useAiEnabled();
  const key = explanationKey(tab.id, detail.source, detail.index);
  const shown = useExplanations((s) => !!s.items[key]);
  if (!enabled || shown) return null;
  return (
    <button
      className="btn small ai-explain-btn"
      title={t('ai.explain.hint')}
      onClick={() => void explainEvent(tab, detail)}
    >
      <Sparkles size={13} /> {t('ai.explain.button')}
    </button>
  );
}

/**
 * Explication de l'évènement par l'IA, sous son texte dans le panneau Détail : elle arrive au
 * fil de l'eau et reste là pendant la session (revenir sur l'évènement la retrouve).
 */
export function EventExplanation({ tab, detail }: { tab: ViewTab; detail: EntryDetail }) {
  const t = useT();
  const enabled = useAiEnabled();
  const key = explanationKey(tab.id, detail.source, detail.index);
  const explanation = useExplanations((s) => s.items[key]);
  if (!enabled || !explanation) return null;
  const busy = !!explanation.opId;

  return (
    <section className={`ai-card${busy ? ' busy' : ''}`} aria-live="polite">
      <header>
        <Sparkles size={13} className="ai-glyph" />
        <span className="title">{t('ai.explain.title')}</span>
        <div className="spacer" />
        {busy ? (
          <button className="btn ghost small" onClick={() => stopExplanation(key)}>
            <Square size={11} /> {t('ai.stop')}
          </button>
        ) : (
          <button
            className="icon-btn small"
            title={t('ai.again')}
            aria-label={t('ai.again')}
            onClick={() => {
              dismissExplanation(key);
              void explainEvent(tab, detail);
            }}
          >
            <RotateCcw size={13} />
          </button>
        )}
        <button
          className="icon-btn small"
          title={t('common.close')}
          aria-label={t('common.close')}
          disabled={busy}
          onClick={() => dismissExplanation(key)}
        >
          <X size={14} />
        </button>
      </header>
      {explanation.text ? (
        <AiAnswer text={explanation.text} />
      ) : (
        <p className="ai-writing">
          <Loader2 size={13} className="spin" /> {t('ai.explain.writing')}
        </p>
      )}
      <p className="ai-note">{t('ai.explain.note')}</p>
    </section>
  );
}
