// Coloration syntaxique du panneau Détail : JSON, piles d'appels (.NET, Java, JavaScript,
// Python), exceptions, niveaux, nombres, identifiants, chemins et URL. Fonctions pures du kit
// du Bestiaire (`@bestiaire/log-render`, testées là-bas) : corriger là-bas.

export {
  highlightSyntax,
  SYNTAX_LIMIT,
  syntaxSegments,
  type SyntaxKind,
  type SyntaxSegment,
  type SyntaxToken,
} from '@bestiaire/log-render';
