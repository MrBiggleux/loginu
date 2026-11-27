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

/**
 * Fichiers du programme de mise à jour de Tauri (`bundle.createUpdaterArtifacts`) : signature
 * d'un installateur (`<installateur>.sig`) et archive macOS `*.app.tar.gz` avec sa signature.
 */
export function estArtefactMiseAJour(nom) {
  return /(\.sig|\.app\.tar\.gz)$/i.test(nom);
}

/**
 * Nom publié d'une archive macOS de mise à jour : Tauri l'écrit sans version ni architecture
 * (`Kagiryu.app.tar.gz`), le site les lit dans le nom (`Kagiryu_1.2.0_aarch64.app.tar.gz`).
 * Les autres fichiers gardent leur nom.
 */
export function nomMiseAJour(nom, version, architecture) {
  const trouve = /^(.*?)\.app\.tar\.gz(\.sig)?$/i.exec(nom);
  if (!trouve || porteLaVersion(nom, version)) return nom;
  return `${trouve[1]}_${version}_${architecture}.app.tar.gz${trouve[2] ?? ''}`;
}

/** Architecture des noms de Tauri pour une cible (`--target`) ou, sans cible, ce poste. */
export function architectureTauri(cible, archDuPoste) {
  if (cible) {
    if (cible.startsWith('universal')) return 'universal';
    return cible.startsWith('aarch64') ? 'aarch64' : 'x64';
  }
  return archDuPoste === 'arm64' ? 'aarch64' : 'x64';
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

/**
 * `package.json` avec sa version remplacée (première clé `"version"`, celle du paquet), mise
 * en forme gardée. `null` sans version.
 */
export function versionDuPaquet(texte, version) {
  const motif = /^(\s*"version"\s*:\s*")[^"]*(")/m;
  return motif.test(texte) ? texte.replace(motif, `$1${version}$2`) : null;
}

/**
 * `Cargo.toml` avec la version de `[package]` ou de `[workspace.package]` remplacée
 * (commentaire de fin de ligne gardé, `version.workspace = true` laissé tel quel). `null`
 * s'il n'en a pas.
 */
export function versionDeCargo(texte, version) {
  let section = '';
  let change = false;
  const lignes = texte.split('\n').map((ligne) => {
    const titre = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(ligne);
    if (titre) section = titre[1].trim();
    if (change || (section !== 'package' && section !== 'workspace.package')) return ligne;
    const trouve = /^(\s*version\s*=\s*")[^"]*(".*)$/.exec(ligne);
    if (!trouve) return ligne;
    change = true;
    return `${trouve[1]}${version}${trouve[2]}`;
  });
  return change ? lignes.join('\n') : null;
}

/**
 * Clé privée des mises à jour (minisign, `tauri signer generate`) fournie par l'environnement,
 * comme pour `tauri signer sign` : son contenu (`TAURI_SIGNING_PRIVATE_KEY`) ou son chemin
 * (`TAURI_SIGNING_PRIVATE_KEY_PATH`). Le mot de passe passe par
 * `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
 */
export function cleDeSignature(env) {
  return Boolean(
    env.TAURI_SIGNING_PRIVATE_KEY?.trim() || env.TAURI_SIGNING_PRIVATE_KEY_PATH?.trim(),
  );
}

/** Signature minisign d'un installateur, publiée à côté de lui (`App_0.2.0_x64-setup.exe.sig`). */
export const nomSignature = (nom) => `${nom}.sig`;

const CLE_PRIVEE =
  'TAURI_SIGNING_PRIVATE_KEY_PATH (chemin de la clé) ou TAURI_SIGNING_PRIVATE_KEY (contenu)';

/**
 * Signature des mises à jour : que faire selon la clé privée (`clePrivee` : fournie ou non),
 * le réglage `signature` (`exigee`, sauf `--sans-signature`) et la clé publique compilée dans
 * l'application (variable nommée par le réglage `clePublique`). `erreur` : une application qui
 * exige des signatures serait publiée sans elles.
 */
export function signatureDesMisesAJour({ clePrivee, exigee = false, nomClePublique, clePublique }) {
  if (!clePrivee) {
    if (nomClePublique && clePublique)
      return {
        signer: false,
        erreur:
          `${nomClePublique} est définie mais pas la clé privée (${CLE_PRIVEE}) : l'application` +
          ' exigerait des signatures que cette version ne publierait pas.',
      };
    if (exigee)
      return {
        signer: false,
        erreur:
          `Clé de signature des mises à jour absente : ${CLE_PRIVEE} ;` +
          ' --sans-signature pour publier sans.',
      };
    return {
      signer: false,
      avertissement: 'pas de clé de signature, installateurs non signés.',
    };
  }
  if (nomClePublique && !clePublique)
    return {
      signer: true,
      avertissement:
        `${nomClePublique} vide : installateurs signés, mais la clé publique n'est pas compilée` +
        ' (mises à jour vérifiées par leur empreinte seule).',
    };
  return { signer: true };
}
