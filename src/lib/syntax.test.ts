import { describe, expect, it } from 'vitest';
import { highlightSyntax, syntaxSegments, type SyntaxKind } from './syntax';

/** Jetons colorés d'un texte, sous la forme `type:texte` (les espaces et le texte simple sont omis). */
const colored = (text: string) =>
  highlightSyntax(text)
    .filter((t) => t.kind !== 'text' && text.slice(t.start, t.end).trim())
    .map((t) => `${t.kind}:${text.slice(t.start, t.end).trim()}`);

const kindOf = (text: string, part: string): SyntaxKind | undefined => {
  const at = text.indexOf(part);
  return highlightSyntax(text).find((t) => t.start <= at && at < t.end)?.kind;
};

describe('coloration syntaxique', () => {
  it('couvre tout le texte, sans trou ni chevauchement', () => {
    const text =
      'ERROR 2026-10-20T08:00:01Z {"id": 42, "ok": true}\n  at A.B.C() in /src/x.cs:line 3';
    const tokens = highlightSyntax(text);
    expect(tokens[0].start).toBe(0);
    expect(tokens[tokens.length - 1].end).toBe(text.length);
    tokens.slice(1).forEach((t, i) => expect(t.start).toBe(tokens[i].end));
  });

  it('colore une pile .NET : exception, méthodes de l’application, cadres du framework', () => {
    const text = [
      'System.InvalidOperationException: Sequence contains no elements',
      '   at System.Linq.ThrowHelper.ThrowNoElementsException()',
      '   at Acme.Orders.OrderService.Load(Int32 id) in C:\\src\\Orders\\OrderService.cs:line 42',
      '   --- End of inner exception stack trace ---',
    ].join('\n');
    expect(kindOf(text, 'System.InvalidOperationException')).toBe('type');
    expect(kindOf(text, 'System.Linq.ThrowHelper')).toBe('library');
    expect(kindOf(text, 'Acme.Orders.OrderService.')).toBe('text');
    expect(kindOf(text, 'Load(')).toBe('method');
    expect(kindOf(text, 'C:\\src')).toBe('path');
    expect(kindOf(text, '42')).toBe('number');
    expect(kindOf(text, '--- End')).toBe('comment');
  });

  it('colore les piles Java, JavaScript et Python', () => {
    const java =
      'Caused by: java.io.IOException: disk full\n\tat com.acme.Store.save(Store.java:88)\n\t... 12 more';
    expect(kindOf(java, 'java.io.IOException')).toBe('type');
    expect(kindOf(java, 'save')).toBe('method');
    expect(kindOf(java, 'Store.java')).toBe('path');
    expect(kindOf(java, '... 12 more')).toBe('comment');

    const js =
      '    at loadOrders (/app/src/orders.js:10:5)\n    at /app/src/index.js:3:1\n    at node:internal/main:1:1';
    expect(kindOf(js, 'loadOrders')).toBe('method');
    expect(kindOf(js, '/app/src/orders.js')).toBe('path');
    expect(kindOf(js, '/app/src/index.js')).toBe('path');
    expect(kindOf(js, 'node:internal')).toBe('library');

    const py =
      '  File "/app/orders.py", line 12, in load\n  File "/usr/lib/python3/site-packages/x.py", line 1, in f';
    expect(kindOf(py, '"/app/orders.py"')).toBe('path');
    expect(kindOf(py, 'load')).toBe('method');
    expect(kindOf(py, 'site-packages')).toBe('library');
  });

  it('ne prend pas une phrase pour un cadre de pile', () => {
    expect(kindOf('  at least 3 retries', 'at')).toBe('text');
  });

  it('colore JSON, niveaux, identifiants et valeurs', () => {
    expect(colored('{"user": "ana", "n": 3, "ok": null}')).toEqual([
      'punct:{',
      'key:"user"',
      'punct::',
      'string:"ana"',
      'punct:,',
      'key:"n"',
      'punct::',
      'number:3',
      'punct:,',
      'key:"ok"',
      'punct::',
      'constant:null',
      'punct:}',
    ]);
    const line =
      'WARN 2026-10-20 08:00:01 user=ana id=0f8fad5b-d9cb-469f-a165-70867728950e from 10.0.0.12:443 GET https://api.acme.test/orders?id=3 in 12ms';
    expect(kindOf(line, 'WARN')).toBe('warn');
    expect(kindOf(line, '2026-10-20 08:00:01')).toBe('constant');
    expect(kindOf(line, 'user')).toBe('key');
    expect(kindOf(line, '0f8fad5b')).toBe('constant');
    expect(kindOf(line, '10.0.0.12')).toBe('number');
    expect(kindOf(line, 'https://')).toBe('url');
    expect(kindOf(line, '12ms')).toBe('number');
    expect(kindOf('timeout: TimeoutException after retry', 'TimeoutException')).toBe('type');
  });

  it('s’arrête après la limite et garde le reste en texte', () => {
    const text = '42 '.repeat(10);
    const tokens = highlightSyntax(text, 6);
    expect(tokens.filter((t) => t.kind === 'number')).toHaveLength(2);
    // L'espace avant la limite et le reste ne font qu'un jeton de texte.
    expect(tokens[tokens.length - 1]).toEqual({ kind: 'text', start: 5, end: text.length });
  });

  it('découpe les jetons aux bornes des résultats de recherche', () => {
    const text = 'id=42 ok';
    const segments = syntaxSegments(text, highlightSyntax(text), [[1, 4]]);
    expect(segments.map((s) => [s.kind, s.text, s.hit])).toEqual([
      ['key', 'i', false],
      ['key', 'd', true],
      ['punct', '=', true],
      ['number', '4', true],
      ['number', '2', false],
      ['text', ' ok', false],
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(text);
  });
});
