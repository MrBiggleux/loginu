import { describe, expect, it } from 'vitest';
import {
  addAnalysis,
  analysisMarkdown,
  KEEP_EVENTS,
  MAX_ANALYSES,
  restoreAnalyses,
  type Analysis,
} from './analyses';

const analysis = (id: string, patch: Partial<Analysis> = {}): Analysis => ({
  id,
  createdAt: 0,
  scope: 'errors',
  view: 'app.log',
  total: 2,
  events: ['a', 'b'],
  sent: 2,
  turns: [{ question: '', text: 'Synthèse' }],
  opId: null,
  ...patch,
});

describe('historique des analyses IA', () => {
  it('ajoute en tête, vide les lignes des anciennes et borne la liste', () => {
    let list: Analysis[] = [];
    for (let i = 0; i < MAX_ANALYSES + 3; i++) list = addAnalysis(list, analysis(`a${i}`));
    expect(list).toHaveLength(MAX_ANALYSES);
    expect(list[0].id).toBe(`a${MAX_ANALYSES + 2}`);
    expect(list.slice(0, KEEP_EVENTS).every((a) => a.events.length === 2)).toBe(true);
    expect(list.slice(KEEP_EVENTS).every((a) => a.events.length === 0)).toBe(true);
    expect(list.at(-1)!.sent).toBe(2);
  });

  it('relit sans demande en cours ni échange vide', () => {
    const list = restoreAnalyses([
      analysis('a', {
        opId: 'x',
        turns: [
          { question: '', text: 'Synthèse' },
          { question: 'Pourquoi ?', text: '' },
        ],
      }),
      analysis('b', { turns: [{ question: '', text: '' }] }),
      { nimporte: 'quoi' },
    ]);
    expect(list.map((a) => a.id)).toEqual(['a']);
    expect(list[0]).toMatchObject({ opId: null, turns: [{ text: 'Synthèse' }] });
    expect(restoreAnalyses(undefined)).toEqual([]);
  });

  it('copie les échanges en Markdown', () => {
    const text = analysisMarkdown(
      analysis('a', {
        turns: [
          { question: '', text: 'Synthèse' },
          { question: 'Pourquoi ?', text: 'Parce que.' },
        ],
      }),
    );
    expect(text).toBe('Synthèse\n\n---\n\n> Pourquoi ?\n\nParce que.');
  });
});
