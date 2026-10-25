/** Réponse d'un modèle en Markdown simple, découpée en blocs pour l'affichage (`AiAnswer`). */

export type Block =
  | { kind: 'p' | 'ul' | 'ol'; lines: string[] }
  | { kind: 'h'; text: string }
  | { kind: 'code'; lines: string[]; open: boolean };

/** Découpe la réponse en blocs : titres `###`, paragraphes, listes, blocs de code. */
export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const last = blocks.at(-1);
    if (last?.kind === 'code' && last.open) {
      if (/^\s*```/.test(line)) last.open = false;
      else last.lines.push(raw);
      continue;
    }
    if (/^\s*```/.test(line)) {
      blocks.push({ kind: 'code', lines: [], open: true });
      continue;
    }
    if (!line.trim()) {
      blocks.push({ kind: 'p', lines: [] });
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: 'h', text: heading[1].replace(/\*\*/g, '') });
      continue;
    }
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      const kind = bullet ? 'ul' : 'ol';
      if (last?.kind === kind) last.lines.push(item[1]);
      else blocks.push({ kind, lines: [item[1]] });
    } else if ((last?.kind === 'ul' || last?.kind === 'ol') && /^\s{2,}\S/.test(raw)) {
      // Suite d'un élément de liste (ligne en retrait).
      last.lines[last.lines.length - 1] += ` ${line.trim()}`;
    } else if (last?.kind === 'p' && last.lines.length) last.lines.push(line);
    else blocks.push({ kind: 'p', lines: [line] });
  }
  return blocks.filter((b) => b.kind === 'h' || b.kind === 'code' || b.lines.length);
}
