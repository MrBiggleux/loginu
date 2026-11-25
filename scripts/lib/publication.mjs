// Publication locale d'une version (scripts/publication.mjs) : notes de version et fichiers
// à publier. Module sans entrée-sortie, testé (publication.test.mjs).

/**
 * Rubriques des notes, dans l'ordre : celles du CHANGELOG des applications de la suite
 * (release-please, voir release-please-config.json de Gitsune) ; les autres types (ci, test,
 * style, chore) ne sont pas montrés.
 */
export const RUBRIQUES = [
  { type: 'feat', titre: '✨ Nouveautés' },
  { type: 'fix', titre: '🐛 Corrections' },
  { type: 'perf', titre: '⚡ Performances' },
  { type: 'refactor', titre: '♻️ Refonte du code' },
  { type: 'docs', titre: '📚 Documentation' },
  { type: 'build', titre: '📦 Build et dépendances' },
];

/** Version de la forme 1.2.3 ou 1.2.3-beta.1 (sans « v »), comme les dossiers du site. */
export const MOTIF_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * Commit Conventional Commits : `type(portée)!: description`, changement important si `!`
 * ou `BREAKING CHANGE:` dans le corps. `null` pour un autre message (fusion, release…).
 */
export function analyserCommit(sujet, corps = '') {
  const trouve = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/.exec(sujet.trim());
  if (!trouve) return null;
  const [, type, portee, important, description] = trouve;
  return {
    type: type.toLowerCase(),
    portee: portee?.trim() || null,
    important: !!important || /^BREAKING[ -]CHANGE:/m.test(corps),
    description: description.trim(),
  };
}

/**
 * Notes d'une version à partir de ses commits (du plus récent au plus ancien), en Markdown
 * simple lu par le site : rubriques `###`, une puce par commit, portée en gras. Commits de
 * release (`chore(main): release 1.2.0`) et doublons ignorés.
 */
export function notesDepuisCommits(commits) {
  const parType = new Map();
  const importants = [];
  const vus = new Set();
  for (const { sujet, corps } of commits) {
    const commit = analyserCommit(sujet, corps);
    if (!commit || /^release\b/i.test(commit.description)) continue;
    const ligne = `* ${commit.portee ? `**${commit.portee}:** ` : ''}${commit.description}`;
    if (vus.has(ligne)) continue;
    vus.add(ligne);
    if (commit.important) importants.push(ligne);
    if (!parType.has(commit.type)) parType.set(commit.type, []);
    parType.get(commit.type).push(ligne);
  }
  const sections = [];
  if (importants.length) sections.push(['⚠️ Changements importants', importants]);
  for (const { type, titre } of RUBRIQUES)
    if (parType.get(type)?.length) sections.push([titre, parType.get(type)]);
  return sections.map(([titre, lignes]) => `### ${titre}\n\n${lignes.join('\n')}`).join('\n\n');
}

/**
 * Section d'une version dans un CHANGELOG.md tenu par release-please (`## [1.2.0](…) (date)`
 * ou `## 1.2.0 (date)`), sans son titre ; liens réduits à leur texte et références de commits
 * retirées (dépôts privés : leurs liens mèneraient à une erreur 404). `null` si absente.
 */
export function sectionDuChangelog(changelog, version) {
  const lignes = (changelog ?? '').replace(/\r\n?/g, '\n').split('\n');
  const echappee = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const titre = new RegExp(`^##\\s+\\[?v?${echappee}\\]?(?:[\\s(]|$)`);
  const debut = lignes.findIndex((l) => titre.test(l));
  if (debut < 0) return null;
  const fin = lignes.findIndex((l, i) => i > debut && /^##\s/.test(l));
  const texte = lignes
    .slice(debut + 1, fin < 0 ? undefined : fin)
    .join('\n')
    .replace(/\s*\(\[[0-9a-f]{7,40}\]\([^)]*\)\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return texte || null;
}

/**
 * Installateurs produits par Tauri (`target/…/release/bundle/…`) à publier, tels que le site
 * les reconnaît : `*-setup.exe`, `*.msi`, `*.dmg`, `*.AppImage`, `*.deb`, `*.rpm`, et les
 * versions portables `*-portable.zip` ; pas les signatures (`*.sig`) ni les archives du
 * programme de mise à jour (`*.app.tar.gz`).
 */
export function estInstallateur(nom) {
  return /(-setup\.exe|\.msi|\.dmg|\.AppImage|\.deb|\.rpm|-portable\.zip)$/i.test(nom);
}

/** Texte des réglages avec ses `{clé}` remplacées (`v{version}` → `v1.2.0`). */
export function gabarit(texte, valeurs) {
  return texte.replace(/\{(\w+)\}/g, (tout, cle) => (cle in valeurs ? valeurs[cle] : tout));
}

/** `propriétaire/dépôt` d'une adresse GitHub (HTTPS ou SSH) ; `null` pour une autre. */
export function depotGitHub(url) {
  const trouve = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return trouve ? trouve[1] : null;
}

/**
 * Le nom du fichier porte-t-il la version ? Tauri l'écrit telle quelle, sauf le paquet RPM
 * (« 1.2.0~beta.1 », un tiret y étant interdit).
 */
export function porteLaVersion(nom, version) {
  return nom.includes(version) || nom.includes(version.replace('-', '~'));
}

/**
 * Version que l'installateur Windows MSI (WiX) refuse : une préversion non numérique
 * (`1.2.0-beta.1`) ; seul l'installateur NSIS est alors produit sous Windows.
 */
export function refuseeParMsi(version) {
  const [, pre] = version.split(/-(.*)/s);
  return pre !== undefined && !/^\d+$/.test(pre);
}

/**
 * Compare deux versions (`0.10.0` > `0.9.2`, `1.0.0` > `1.0.0-beta.2`), comme le site du
 * Bestiaire (scripts/lib/fichiers.mjs, `comparerVersions`).
 */
export function comparerVersions(a, b) {
  const [noyauA, preA] = a.split(/-(.*)/s);
  const [noyauB, preB] = b.split(/-(.*)/s);
  const na = noyauA.split('.').map(Number);
  const nb = noyauB.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (na[i] !== nb[i]) return na[i] - nb[i];
  if (preA === preB) return 0;
  if (preA === undefined) return 1; // une version finale passe devant ses préversions
  if (preB === undefined) return -1;
  return preA.localeCompare(preB, 'en', { numeric: true });
}

/** Versions et dates des sections d'un CHANGELOG.md tenu par release-please. */
export function versionsDuChangelog(changelog) {
  const titre =
    /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?:\([^)]*\))?\s*(?:\((\d{4}-\d{2}-\d{2})\))?/;
  return (changelog ?? '')
    .split(/\r?\n/)
    .map((ligne) => titre.exec(ligne))
    .filter(Boolean)
    .map(([, version, date]) => ({ version, date: date ?? '' }));
}

/**
 * Entrée de `historique.json`, au format du site du Bestiaire (`historiqueDepuisReleases`) :
 * version, date (AAAA-MM-JJ), préversion, notes en Markdown.
 */
export function entreeHistorique(version, date, notes) {
  return { version, date, prerelease: version.includes('-'), notes };
}

/**
 * Historique complété : les entrées de `ajouts` remplacent celles de même version de `base`,
 * le tout de la plus récente à la plus ancienne version.
 */
export function fusionnerHistorique(base, ajouts) {
  const parVersion = new Map();
  for (const entree of [...(Array.isArray(base) ? base : []), ...ajouts])
    if (entree && MOTIF_VERSION.test(entree.version ?? '')) parVersion.set(entree.version, entree);
  return [...parVersion.values()].sort((a, b) => comparerVersions(b.version, a.version));
}
