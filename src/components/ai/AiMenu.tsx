import {
  Check,
  Loader2,
  ScanSearch,
  Settings2,
  Sparkles,
  Square,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import type { AiFilters } from '../../lib/aiFilters';
import { backend } from '../../lib/backend';
import { describeFilter } from '../../lib/labels';
import { matches, shortcutLabel } from '../../lib/shortcuts';
import { analyze, aiSearch, applyAiFilters } from '../../store/ai';
import { markedCount } from '../../store/actions';
import { openAiSettings, useAiEnabled, useAiReady } from '../../store/assist';
import type { ViewTab } from '../../store/views';
import { Popover } from '../Popover';
import { MenuItem } from '../ui';

/** Recherche en cours, proposition à appliquer, ou erreur. */
type SearchState =
  | { kind: 'idle' }
  | { kind: 'running'; opId: string; text: string }
  | { kind: 'proposal'; result: AiFilters }
  | { kind: 'error'; message: string };

/**
 * Bouton « IA » de la barre d'outils (rien si les fonctions IA sont éteintes) : recherche
 * décrite en langage naturel, transformée en filtres vérifiés avant d'être appliqués, et
 * analyses (erreurs de la vue, lignes sélectionnées). Raccourci : {mod}+K.
 */
export function AiMenu({ tab }: { tab: ViewTab }) {
  const t = useT();
  const enabled = useAiEnabled();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!matches(e, 'aiSearch')) return;
      e.preventDefault();
      setAnchor((open) => (open ? null : button.current));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);

  if (!enabled) return null;
  return (
    <>
      <button
        ref={button}
        className={`icon-btn ai-menu-btn${anchor ? ' active' : ''}`}
        title={t('ai.menu.title', { shortcut: shortcutLabel('aiSearch', t) })}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <Sparkles size={16} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={400}>
          <AiMenuContent tab={tab} onClose={() => setAnchor(null)} />
        </Popover>
      )}
    </>
  );
}

function AiMenuContent({ tab, onClose }: { tab: ViewTab; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const ready = useAiReady();
  const [description, setDescription] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const input = useRef<HTMLTextAreaElement>(null);
  const marked = markedCount(tab);

  useEffect(() => {
    input.current?.focus();
  }, [ready]);
  // Popover fermé pendant une recherche : la demande est arrêtée.
  const running = state.kind === 'running' ? state.opId : null;
  useEffect(() => {
    return () => {
      if (running) void backend.aiCancel(running);
    };
  }, [running]);

  const search = async () => {
    const text = description.trim();
    if (!text || state.kind === 'running') return;
    const opId = crypto.randomUUID();
    setState({ kind: 'running', opId, text: '' });
    try {
      const result = await aiSearch(tab, text, opId, (partial) =>
        setState((s) => (s.kind === 'running' ? { ...s, text: partial } : s)),
      );
      setState({ kind: 'proposal', result });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') setState({ kind: 'idle' });
      else setState({ kind: 'error', message: describeError(error, t) });
    }
  };

  const apply = async (result: AiFilters) => {
    await applyAiFilters(tab, result);
    onClose();
  };

  const run = (action: () => unknown) => () => {
    onClose();
    void action();
  };

  return (
    <div className="ai-menu">
      <h4>
        <Sparkles size={13} className="ai-glyph" /> {t('ai.menu.heading')}
      </h4>
      {!ready ? (
        <div className="ai-setup">
          <p>{t('ai.setup')}</p>
          <button className="btn primary small" onClick={run(openAiSettings)}>
            <Settings2 size={13} /> {t('ai.openSettings')}
          </button>
        </div>
      ) : (
        <form
          className="ai-search"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label className="ai-search-label" htmlFor="ai-search-input">
            {t('ai.search.label')}
          </label>
          <textarea
            id="ai-search-input"
            ref={input}
            className="input"
            rows={2}
            spellCheck
            value={description}
            placeholder={t('ai.search.placeholder')}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void search();
              }
            }}
          />
          {state.kind === 'running' ? (
            <div className="ai-search-actions">
              <span className="ai-writing">
                <Loader2 size={13} className="spin" /> {t('ai.search.running')}
              </span>
              <div className="spacer" />
              <button
                type="button"
                className="btn ghost small"
                onClick={() => void backend.aiCancel(state.opId)}
              >
                <Square size={11} /> {t('ai.stop')}
              </button>
            </div>
          ) : (
            <div className="ai-search-actions">
              <span className="ai-note">{t('ai.search.note')}</span>
              <div className="spacer" />
              <button type="submit" className="btn primary small" disabled={!description.trim()}>
                <ScanSearch size={13} /> {t('ai.search.submit')}
              </button>
            </div>
          )}
          {state.kind === 'error' && (
            <p className="ai-error">
              <TriangleAlert size={13} /> {state.message}
            </p>
          )}
          {state.kind === 'proposal' && (
            <div className="ai-proposal">
              {state.result.summary && (
                <p className="ai-proposal-summary">{state.result.summary}</p>
              )}
              {state.result.filters.length > 0 ? (
                <>
                  <div className="ai-proposal-chips">
                    {proposalChips(state.result).map((f, i) => (
                      <span key={i} className="chip filter-chip on">
                        <span className="chip-label">
                          {describeFilter(f, state.result.filters, t, locale)}
                        </span>
                      </span>
                    ))}
                  </div>
                  <div className="ai-search-actions">
                    <span className="ai-note">{t('ai.search.replaces')}</span>
                    <div className="spacer" />
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => setState({ kind: 'idle' })}
                    >
                      <X size={13} /> {t('ai.search.discard')}
                    </button>
                    <button
                      type="button"
                      className="btn primary small"
                      onClick={() => void apply(state.result)}
                    >
                      <Check size={13} /> {t('ai.search.apply')}
                    </button>
                  </div>
                </>
              ) : (
                <p className="ai-note">{t('ai.search.none')}</p>
              )}
            </div>
          )}
        </form>
      )}
      <div className="menu-separator" />
      <div className="menu">
        <MenuItem
          icon={<TriangleAlert size={13} />}
          label={t('ai.menu.errors')}
          disabled={!ready}
          onClick={run(() => analyze(tab, 'errors'))}
        />
        <MenuItem
          icon={<Sparkles size={13} />}
          label={marked > 0 ? t('ai.menu.selection', { count: marked }) : t('ai.menu.noSelection')}
          disabled={!ready || marked === 0}
          onClick={run(() => analyze(tab, 'selection'))}
        />
        <MenuItem
          icon={<Settings2 size={13} />}
          label={t('ai.menu.settings')}
          onClick={run(openAiSettings)}
        />
      </div>
    </div>
  );
}

/** Un chip par filtre proposé, un seul pour la période (deux filtres). */
function proposalChips(result: AiFilters) {
  const seen = new Set<string>();
  return result.filters.filter((f) => {
    if (!f.group) return true;
    if (seen.has(f.group)) return false;
    seen.add(f.group);
    return true;
  });
}
