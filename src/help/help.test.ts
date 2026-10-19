import { describe, expect, it } from 'vitest';
import { en } from './en';
import { fr } from './fr';
import { fill, HELP_TOPICS, helpContent, parseInline, searchTopics } from './index';

const values = {
  http: 'http://localhost:5341',
  otlp: 'http://localhost:4318',
  udpPort: '7071',
  syslogPort: '514',
  host: 'srv-logs',
  mod: 'Ctrl',
};

describe('aide intégrée', () => {
  it('fournit tous les sujets dans chaque langue, avec des liens valides', () => {
    for (const content of [fr, en]) {
      for (const id of HELP_TOPICS) {
        const topic = content.topics[id];
        expect(topic.title, id).toBeTruthy();
        expect(topic.blocks.length, id).toBeGreaterThan(0);
        // Un lien [texte](#sujet) vers un sujet inconnu resterait du texte brut.
        const texts = JSON.stringify(topic.blocks);
        for (const [, target] of texts.matchAll(/\]\(#([\w-]+)\)/g)) {
          expect(HELP_TOPICS, `${id} → ${target}`).toContain(target);
        }
      }
    }
    expect(helpContent('de')).toBe(fr);
  });

  it('remplace les valeurs des réglages, pas les modèles des bibliothèques', () => {
    expect(fill('OTEL_EXPORTER_OTLP_ENDPOINT={otlp}', values)).toBe(
      'OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318',
    );
    expect(fill('{Timestamp:HH:mm} {host}:{syslogPort} %property{NDC}', values)).toBe(
      '{Timestamp:HH:mm} srv-logs:514 %property{NDC}',
    );
  });

  it('cherche sans tenir compte des accents ni de la casse, titres en tête', () => {
    expect(searchTopics(fr, '')).toEqual([...HELP_TOPICS]);
    expect(searchTopics(fr, 'serilog')[0]).toBe('serilog');
    expect(searchTopics(fr, 'RECEPTION syslog')).toContain('syslog');
    expect(searchTopics(fr, 'kubernetes')).toContain('containers');
    expect(searchTopics(fr, 'zzz introuvable')).toEqual([]);
  });

  it('met en forme le code, le gras et les liens', () => {
    expect(parseInline('Voir **le format** `CLEF` et [Serilog](#serilog).')).toEqual([
      { kind: 'text', text: 'Voir ' },
      { kind: 'bold', text: 'le format' },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'CLEF' },
      { kind: 'text', text: ' et ' },
      { kind: 'link', text: 'Serilog', topic: 'serilog' },
      { kind: 'text', text: '.' },
    ]);
    expect(parseInline('[inconnu](#nulle-part)')).toEqual([
      { kind: 'text', text: '[inconnu](#nulle-part)' },
    ]);
  });
});
