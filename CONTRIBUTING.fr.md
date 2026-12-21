[English](CONTRIBUTING.md) · **Français**

# Contribuer à Loginu

Loginu est public pour être lu et réutilisé (licence GPL-3.0-or-later, voir [LICENSE](LICENSE) ;
les bibliothèques .NET de `dotnet/` sont sous licence MIT), mais il est maintenu par son auteur
seul : **les pull requests extérieures ne sont pas fusionnées**.

- Un bug, une idée ou un format de log à prendre en charge : ouvrez une issue (modèles fournis).
  Retirez d'abord tout ce qui est sensible des logs collés (noms de machines, adresses,
  utilisateurs, jetons).
- Une vulnérabilité : voir [SECURITY.fr.md](SECURITY.fr.md), jamais une issue publique.
- Vous êtes libre de forker le dépôt et d'adapter le code selon les termes de la licence.

La suite de cette page décrit la façon de travailler sur le projet, pour l'auteur et pour les
forks.

## Mise en route

Voir la section « Développement » du [README](README.fr.md). En bref :
`git submodule update --init` (kit du Bestiaire, `vendor/bestiaire`), `npm install` puis
`npm run app`. Pour travailler sur l'interface seule, `npm run dev` l'ouvre dans le navigateur
avec un moteur de démonstration (logs générés).

## Organisation

- Une issue par sujet ; le flux complet (projet, versions, releases) est décrit dans
  [docs/GITHUB.md](docs/GITHUB.md).
- Une branche par issue, une PR par branche, fusion en _squash_.
- Le **titre de la PR** suit [Conventional Commits](https://www.conventionalcommits.org/fr/) :
  `feat(formats): support Serilog JSON`, `fix: sorting of sources without timestamps`… (en anglais)
  Il devient le message du commit et alimente le CHANGELOG.

## Conventions

- **Rust** : `cargo fmt`, `cargo clippy -- -D warnings`. Le moteur (`crates/loginu-core`) ne
  dépend pas de Tauri : ajoutez-y les tests (fichiers temporaires avec `tempfile`).
- **TypeScript** : Prettier + ESLint (`npm run format`, `npm run lint`), mode `strict`.
- **Langues** : documentation, messages de commit, pull requests et CHANGELOG en anglais.
  Textes de l'interface : le français est la référence typée, la traduction anglaise est
  obligatoire (`src/i18n/locales/`). Les commentaires du code sont en français pour l'instant :
  suivre la langue du fichier.
- **Données réelles** : n'ajoutez jamais de logs de production au dépôt (noms, e-mails,
  machines…). Les exemples de `samples/` sont fictifs.

## Ajouter un format

Le moteur d'analyse est partagé avec les autres applications de la suite : il vit dans le
dépôt `bestiaire` (`crates/bestiaire-logparse`, sous-module `vendor/bestiaire`). Un format se
corrige ou s'ajoute **là-bas** (PR sur `bestiaire`), puis le sous-module est monté ici
(`git -C vendor/bestiaire checkout <commit>` et `git add vendor/bestiaire`).

- **Format texte** : souvent un simple profil regex suffit, dans `builtin_profiles` de
  `crates/bestiaire-logparse/src/profiles.rs`, puis
  `BESTIAIRE_BLESS=1 cargo test -p bestiaire-logparse` pour régénérer sa copie lue par les
  interfaces (`packages/log-render/src/builtin.json`) ; testable dans _Réglages → Formats_.
- **Format structuré** (JSON, XML…) : un décodeur dans `formats.rs` du même crate, une
  variante de `FormatKind`, sa détection dans `detect.rs`, et un exemple fictif dans
  `fixtures/` (et dans `samples/` ici).

## Ajouter une langue

1. Copier `src/i18n/locales/en.ts` en `src/i18n/locales/xx.ts` et traduire les textes. Le type
   `Messages` garantit qu'aucune clé ne manque : TypeScript refuse de compiler sinon.
2. Ajouter la langue dans `LANGUAGES` (`src/i18n/languages.ts`) avec sa locale (formats de
   nombres et de dates) et son drapeau, importé de `country-flag-icons/react/3x2` (SVG :
   rendu identique sous Windows, macOS et Linux, contrairement aux drapeaux emoji).
3. `npm test` vérifie que toutes les clés sont présentes et non vides.

Dans le code, les textes passent par `const t = useT()` puis `t('section.cle', { variable })`
(clés autocomplétées). Les pluriels s'écrivent `{ one: '…', other: '…' }` avec un paramètre
`count`. Les erreurs du moteur Rust arrivent sous forme de codes (`errors.*`), traduits par
`describeError`.
