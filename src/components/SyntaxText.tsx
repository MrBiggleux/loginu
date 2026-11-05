import { SyntaxText as KitSyntaxText } from '@bestiaire/log-render';
import type { Range16 } from '../lib/types';
import { useSettings } from '../store/settings';

/**
 * Texte coloré (JSON, piles d'appels, niveaux, valeurs) avec les résultats de recherche
 * surlignés par-dessus. Sans coloration (réglage), le texte n'a que les résultats. Le rendu
 * vient du kit du Bestiaire (`<SyntaxText>` sans état de `@bestiaire/log-render`) ; ici, le
 * réglage lu dans le store.
 * Astuce React : un sélecteur étroit (`s.syntaxHighlight`) ne redessine le texte que si ce
 * réglage change.
 */
export function SyntaxText({ text, ranges }: { text: string; ranges?: Range16[] }) {
  const enabled = useSettings((s) => s.syntaxHighlight);
  return <KitSyntaxText text={text} ranges={ranges} enabled={enabled} />;
}
