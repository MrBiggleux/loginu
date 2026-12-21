// Aide intégrée : contenu par langue, valeurs des réglages, recherche, mise en forme du
// texte. Fonctions pures, testées à part (`help.test.ts`).
import { en } from './en';
import { fr } from './fr';
import changelog from '../../CHANGELOG.md?raw';
import { parseChangelog, releasesIn, type Release } from '../lib/releaseNotes';
import changelogFr from './changelog/fr.md?raw';
import { HELP_TOPICS, type HelpBlock, type HelpContent, type HelpTopicId } from './types';

export {
  HELP_TOPICS,
  TOPIC_GROUP,
  type HelpBlock,
  type HelpTopicId,
  type TourAction,
  type TourStep,
} from './types';

/** Notes de version de l'application (CHANGELOG.md, en anglais, lu au build). */
export const RELEASES = parseChangelog(changelog);

/** Traductions du changelog (l'anglais est l'original). */
export const TRANSLATED_RELEASES: Partial<Record<string, Release[]>> = {
  fr: parseChangelog(changelogFr, ' : '),
};

/** Notes de version dans la langue de l'interface (anglais faute de traduction). */
export const releaseNotesIn = (language: string) =>
  releasesIn(language, RELEASES, TRANSLATED_RELEASES);

const CONTENT: Record<string, HelpContent> = { fr, en };

/** Aide dans la langue de l'interface (le français à défaut). */
export const helpContent = (language: string) => CONTENT[language] ?? fr;

/** Valeurs des réglages reprises dans les extraits : adresses, ports, touche de commande. */
export interface HelpValues {
  http: string;
  otlp: string;
  udpPort: string;
  syslogPort: string;
  host: string;
  mod: string;
}

/** Remplace {http}, {otlp}… ; les autres accolades (modèles Serilog, NLog) restent. */
export const fill = (text: string, values: HelpValues) =>
  text.replace(/\{(http|otlp|udpPort|syslogPort|host|mod)\}/g, (_, key: keyof HelpValues) =>
    String(values[key]),
  );

/** Langue d'un contenu d'aide (pour lire les notes de version dans la même langue). */
const languageOf = (content: HelpContent) =>
  Object.keys(CONTENT).find((code) => CONTENT[code] === content) ?? 'fr';

/** Texte brut d'un bloc, pour la recherche (notes de version dans `language`). */
function blockText(block: HelpBlock, language: string): string {
  switch (block.type) {
    case 'p':
    case 'h':
    case 'tip':
      return block.text;
    case 'list':
    case 'steps':
      return block.items.join(' ');
    case 'code':
      return `${block.title ?? ''} ${block.code}`;
    case 'table':
      return [...block.head, ...block.rows.flat()].join(' ');
    case 'action':
    case 'tour':
      return block.label;
    case 'releases':
      return releaseNotesIn(language)
        .flatMap((r) => [r.version, ...r.sections.flatMap((s) => s.items)])
        .join(' ');
    case 'shortcuts':
      return '';
  }
}

/** Minuscules, sans accents : « Réception » est trouvé avec « reception ». */
export const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Sujets correspondant à la recherche : chaque mot doit figurer dans le titre, le résumé,
 * les mots-clés ou le contenu. Les sujets dont le titre correspond viennent en tête.
 */
export function searchTopics(content: HelpContent, query: string): HelpTopicId[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...HELP_TOPICS];
  const language = languageOf(content);
  const scored = HELP_TOPICS.flatMap((id) => {
    const topic = content.topics[id];
    const title = normalize(topic.title);
    const all = normalize(
      [
        topic.title,
        topic.summary,
        topic.keywords ?? '',
        ...topic.blocks.map((b) => blockText(b, language)),
      ].join(' '),
    );
    if (!words.every((w) => all.includes(w))) return [];
    return [{ id, inTitle: words.some((w) => title.includes(w)) }];
  });
  return [...scored.filter((s) => s.inTitle), ...scored.filter((s) => !s.inTitle)].map((s) => s.id);
}

export type InlinePart =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; text: string; topic: HelpTopicId };

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(#[\w-]+\))/g;

/** Découpe un texte en morceaux : `code`, **gras**, [lien](#sujet) et texte simple. */
export function parseInline(text: string): InlinePart[] {
  return text
    .split(INLINE)
    .filter(Boolean)
    .map((part): InlinePart => {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 1)
        return { kind: 'code', text: part.slice(1, -1) };
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
        return { kind: 'bold', text: part.slice(2, -2) };
      const link = /^\[([^\]]+)\]\(#([\w-]+)\)$/.exec(part);
      if (link && (HELP_TOPICS as readonly string[]).includes(link[2]))
        return { kind: 'link', text: link[1], topic: link[2] as HelpTopicId };
      return { kind: 'text', text: part };
    });
}
