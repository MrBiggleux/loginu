// Notes de version (traductions comme Gitsune et Datanuki) : le CHANGELOG.md tenu par
// release-please (en anglais) et ses traductions (`help/changelog/<langue>.md`, mêmes versions
// et mêmes éléments), lus au build (`?raw`, dans `help/index.ts`) et découpés par version.
// Fonctions pures, testées à part (`releaseNotes.test.ts`).

export interface ReleaseSection {
  /** Titre de la section (« ✨ Nouveautés », « 🐛 Corrections »…). */
  title: string;
  items: string[];
}

export interface Release {
  version: string;
  /** Date de publication (AAAA-MM-JJ), si indiquée. */
  date: string | null;
  sections: ReleaseSection[];
  /** Texte d'origine (anglais) faute de traduction de cette version. */
  untranslated?: boolean;
}

/** Version de l'application (package.json), posée par Vite au build. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

/**
 * Versions du changelog, de la plus récente à la plus ancienne. Les liens de release-please
 * (commits, issues, comparaison) sont retirés : il reste le texte des éléments.
 */
export function parseChangelog(markdown: string, scopeSeparator = ': '): Release[] {
  const releases: Release[] = [];
  let section: ReleaseSection | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const version =
      /^##\s+\[?v?(\d+\.\d+\.\d+[^\]\s]*)\]?(?:\([^)]*\))?\s*(?:\((\d{4}-\d{2}-\d{2})\))?/.exec(
        line,
      );
    if (version) {
      releases.push({ version: version[1], date: version[2] ?? null, sections: [] });
      section = null;
      continue;
    }
    const release = releases[releases.length - 1];
    if (!release) continue;
    const heading = /^###\s+(.+?)\s*$/.exec(line);
    if (heading) {
      section = { title: heading[1], items: [] };
      release.sections.push(section);
      continue;
    }
    const item = /^\s*[*-]\s+(.+?)\s*$/.exec(line);
    if (item && section) section.items.push(cleanItem(item[1], scopeSeparator));
  }
  return releases.filter((r) => r.sections.some((s) => s.items.length > 0));
}

/** Texte d'un élément sans ses références : `([#22](…))`, `([61d4a4a](…))`, `**portée:**`. */
export function cleanItem(text: string, scopeSeparator = ': '): string {
  return text
    .replace(/\s*\(\[[^\]]*\]\([^)]*\)\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\*\*([^*]+):\*\*\s*/, `$1${scopeSeparator}`)
    .trim();
}

/** Comparaison de versions `x.y.z` (les suffixes de préversion sont ignorés). */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .split(/[.-]/)
      .slice(0, 3)
      .map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Notes dans une langue : chaque version de l'original (anglais), traduite si sa traduction
 * existe, sinon en anglais (`untranslated`). Les versions traduites d'avance (pas encore dans
 * l'original) attendent l'original ; la date est toujours celle de l'original.
 */
export function releasesIn(
  language: string,
  original: Release[],
  translated: Partial<Record<string, Release[]>>,
): Release[] {
  const list = translated[language];
  if (!list) return original;
  return original.map((release) => {
    const found = list.find((r) => r.version === release.version);
    return found ? { ...found, date: release.date } : { ...release, untranslated: true };
  });
}

/** Versions publiées après `seen` (exclue) et jusqu'à `current` (incluse). */
export const releasesSince = (releases: Release[], seen: string | null, current: string) =>
  releases.filter(
    (r) =>
      compareVersions(r.version, current) <= 0 &&
      (seen === null || compareVersions(r.version, seen) > 0),
  );

/** Que montrer au démarrage : la prise en main (nouvelle installation), les nouveautés
 *  (mise à jour), ou rien. `knownUser` : des réglages existent déjà (installation d'avant
 *  les notes de version). */
export function startupNotice(
  seen: string | null,
  current: string,
  knownUser: boolean,
): 'tour' | 'releases' | null {
  if (seen === null) return knownUser ? 'releases' : 'tour';
  return compareVersions(current, seen) > 0 ? 'releases' : null;
}
