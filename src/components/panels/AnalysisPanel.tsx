import {
  ClipboardCopy,
  Loader2,
  MessageCircleQuestion,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { currentLocale, useT } from '../../i18n';
import { analysisMarkdown, type Analysis } from '../../lib/analyses';
import { formatCount } from '../../lib/text';
import { runAnalysis, shownAnalysis, stopAnalysis, useAnalyses } from '../../store/ai';
import type { Zone } from '../../store/layout';
import { useViews, type ViewTab } from '../../store/views';
import { AiAnswer } from '../ai/AiAnswer';
import { Select } from '../Select';

/** Date et heure d'une analyse, courtes. */
const when = (at: number) =>
  new Date(at).toLocaleString(currentLocale(), { dateStyle: 'short', timeStyle: 'short' });

/**
 * Panneau « Analyses IA » : synthèse des lignes sélectionnées ou des erreurs d'une vue
 * (résumé, chronologie, cause probable, pistes), puis questions sur ces mêmes évènements.
 * Les analyses sont gardées d'une session à l'autre : la liste du haut rouvre les
 * précédentes. La réponse arrive au fil de l'eau.
 */
export function AnalysisPanel(_: { tab: ViewTab; side: Zone }) {
  const t = useT();
  const analyses = useAnalyses((s) => s.analyses);
  const analysis = useAnalyses(shownAnalysis);

  if (!analysis) {
    return (
      <div className="analysis-panel">
        <div className="panel-empty centered">
          <Sparkles size={22} />
          <p>{t('ai.analysis.none')}</p>
        </div>
      </div>
    );
  }

  const copy = async () => {
    await navigator.clipboard.writeText(analysisMarkdown(analysis));
    useViews.getState().toast(t('ai.analysis.copied'), 'info');
  };
  const busy = !!analysis.opId;

  return (
    <div className="analysis-panel">
      <div className="panel-toolbar">
        <div className="analysis-pick">
          <Select
            value={analysis.id}
            aria-label={t('ai.analysis.history')}
            style={{ width: 320 }}
            options={analyses.map((a) => ({
              value: a.id,
              label: `${t(`ai.analysis.short.${a.scope}`)} · ${a.view}`,
              hint: `${when(a.createdAt)} · ${t('ai.analysis.count', { count: formatCount(a.total) })}`,
            }))}
            onChange={(id) => useAnalyses.getState().select(id)}
          />
        </div>
        <button
          className="icon-btn small"
          title={t('ai.analysis.copy')}
          aria-label={t('ai.analysis.copy')}
          disabled={!analysis.turns.at(-1)?.text}
          onClick={() => void copy()}
        >
          <ClipboardCopy size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('ai.analysis.again')}
          aria-label={t('ai.analysis.again')}
          disabled={busy || analysis.events.length === 0}
          onClick={() => void runAnalysis(analysis.id, '')}
        >
          <RotateCcw size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('ai.analysis.remove')}
          aria-label={t('ai.analysis.remove')}
          onClick={() => useAnalyses.getState().remove(analysis.id)}
        >
          <Trash2 size={14} />
        </button>
      </div>
      {/* Astuce React : la clé remonte la conversation à chaque changement d'analyse
          (défilement et question en cours repartent de zéro). */}
      <Conversation key={analysis.id} analysis={analysis} />
    </div>
  );
}

/** Échanges d'une analyse et champ de question. */
function Conversation({ analysis }: { analysis: Analysis }) {
  const t = useT();
  const [question, setQuestion] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const busy = !!analysis.opId;
  const last = analysis.turns.at(-1);
  const closed = analysis.events.length === 0;

  // Le texte qui arrive reste visible (défilement vers le bas, sauf si l'on remonte lire).
  useEffect(() => {
    const el = body.current;
    if (!el || !busy) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [last?.text, busy]);

  const ask = () => {
    const text = question.trim();
    if (!text || busy) return;
    setQuestion('');
    void runAnalysis(analysis.id, text);
  };

  return (
    <>
      <div className="analysis-scroll" ref={body} aria-live="polite">
        <p className="analysis-meta">
          <strong>{t(`ai.analysis.heading.${analysis.scope}`)}</strong>
          <span>
            {t('ai.analysis.subtitle', {
              view: analysis.view,
              count: formatCount(analysis.total),
              sent: formatCount(analysis.sent),
            })}
          </span>
          <span>{when(analysis.createdAt)}</span>
        </p>
        {analysis.turns.map((turn, i) => {
          const streaming = busy && i === analysis.turns.length - 1;
          return (
            <div key={i} className="ai-turn">
              {turn.question && (
                <p className="ai-question">
                  <MessageCircleQuestion size={14} /> {turn.question}
                </p>
              )}
              {turn.text ? (
                <AiAnswer text={turn.text} className={streaming ? 'streaming' : undefined} />
              ) : (
                streaming && (
                  <p className="ai-writing">
                    <Loader2 size={13} className="spin" />{' '}
                    {t('ai.analysis.reading', { sent: formatCount(analysis.sent) })}
                  </p>
                )
              )}
            </div>
          );
        })}
      </div>
      <footer className="analysis-foot">
        {closed ? (
          <p className="ai-note">{t('ai.analysis.archived')}</p>
        ) : (
          <form
            className="ai-ask"
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
          >
            <input
              className="input"
              value={question}
              placeholder={t('ai.analysis.askPlaceholder')}
              aria-label={t('ai.analysis.ask')}
              onChange={(e) => setQuestion(e.target.value)}
            />
            {busy ? (
              <button type="button" className="btn" onClick={() => stopAnalysis(analysis.id)}>
                <Square size={12} /> {t('ai.stop')}
              </button>
            ) : (
              <button type="submit" className="btn primary" disabled={!question.trim()}>
                <MessageCircleQuestion size={14} /> {t('ai.analysis.ask')}
              </button>
            )}
          </form>
        )}
        <p className="ai-note">{t('ai.analysis.note')}</p>
      </footer>
    </>
  );
}
