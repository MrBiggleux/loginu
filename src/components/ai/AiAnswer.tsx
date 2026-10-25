import { Fragment, type ReactNode } from 'react';
import { parseInline } from '../../help';
import { blocksOf, type Block } from '../../lib/aiMarkdown';

/** Texte avec `code` et **gras** (réponse du modèle, en Markdown simple). */
function InlineText({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((part, i) =>
        part.kind === 'code' ? (
          <code key={i}>{part.text}</code>
        ) : part.kind === 'bold' ? (
          <strong key={i}>{part.text}</strong>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * Réponse d'un modèle en Markdown simple : titres, paragraphes, listes, `code` et blocs de
 * code. Le texte arrive au fil de l'eau : un bloc de code pas encore fermé s'affiche déjà.
 */
export function AiAnswer({ text, className }: { text: string; className?: string }) {
  const render = (block: Block, i: number): ReactNode => {
    switch (block.kind) {
      case 'h':
        return (
          <h4 key={i}>
            <InlineText text={block.text} />
          </h4>
        );
      case 'code':
        return <pre key={i}>{block.lines.join('\n')}</pre>;
      case 'ul':
      case 'ol': {
        const List = block.kind;
        return (
          <List key={i}>
            {block.lines.map((l, j) => (
              <li key={j}>
                <InlineText text={l} />
              </li>
            ))}
          </List>
        );
      }
      default:
        return (
          <p key={i}>
            <InlineText text={block.lines.join(' ')} />
          </p>
        );
    }
  };
  return (
    <div className={`ai-answer${className ? ` ${className}` : ''}`}>
      {blocksOf(text).map(render)}
    </div>
  );
}
