import { describe, expect, it } from 'vitest';
import { blocksOf } from './aiMarkdown';

describe('blocksOf', () => {
  it('découpe titres, paragraphes, listes et code', () => {
    const text = [
      '### Résumé',
      'La base ne répond plus',
      'depuis 10:02.',
      '',
      '- 42 × `Connection refused`',
      '  entre 10:02 et 10:05',
      '- un **timeout**',
      '1. Vérifier le service',
      '```sql',
      'SELECT 1;',
      '```',
    ].join('\n');
    expect(blocksOf(text)).toEqual([
      { kind: 'h', text: 'Résumé' },
      { kind: 'p', lines: ['La base ne répond plus', 'depuis 10:02.'] },
      { kind: 'ul', lines: ['42 × `Connection refused` entre 10:02 et 10:05', 'un **timeout**'] },
      { kind: 'ol', lines: ['Vérifier le service'] },
      { kind: 'code', lines: ['SELECT 1;'], open: false },
    ]);
  });

  it('affiche un bloc de code encore ouvert (flux)', () => {
    expect(blocksOf('```\nSELECT')).toEqual([{ kind: 'code', lines: ['SELECT'], open: true }]);
  });
});
