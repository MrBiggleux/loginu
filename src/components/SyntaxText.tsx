import { useMemo } from 'react';
import { highlightSyntax, syntaxSegments } from '../lib/syntax';
import type { Range16 } from '../lib/types';
import { useSettings } from '../store/settings';
import { Highlighted } from './LogTable';

/**
 * Texte coloré (JSON, piles d'appels, niveaux, valeurs) avec les résultats de recherche
 * surlignés par-dessus. Sans coloration (réglage), le texte n'a que les résultats.
 * Astuce React : `useMemo` évite de recolorer à chaque rendu tant que le texte ne change pas.
 */
export function SyntaxText({ text, ranges }: { text: string; ranges?: Range16[] }) {
  const enabled = useSettings((s) => s.syntaxHighlight);
  const segments = useMemo(
    () => (enabled ? syntaxSegments(text, highlightSyntax(text), ranges) : null),
    [enabled, text, ranges],
  );
  if (!segments) return <Highlighted text={text} ranges={ranges} />;
  return (
    <>
      {segments.map((s, i) => {
        // Résultat de recherche : couleurs du surlignage, lisibles sur tous les thèmes.
        if (s.hit) return <mark key={i}>{s.text}</mark>;
        return s.kind === 'text' ? (
          s.text
        ) : (
          <span key={i} className={`syn-${s.kind}`}>
            {s.text}
          </span>
        );
      })}
    </>
  );
}
