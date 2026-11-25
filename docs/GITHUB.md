# Organisation GitHub : issues, Projects et releases

## Cycle de vie d'une évolution

1. **Issue** : un besoin = une issue, créée depuis un modèle (bug, fonctionnalité, nouveau
   format). Labels `type:`, `zone:`, `priorité:` ; une issue neuve porte `à trier`.
2. **Projet** : l'issue arrive dans le tableau Loginu (voir ci-dessous) et y suit les colonnes
   _Backlog → Prêt → En cours → En revue → Terminé_.
3. **Branche + PR** : le titre de la PR suit [Conventional Commits](https://www.conventionalcommits.org/fr/)
   (non vérifié automatiquement : il fixe la version), et sa description contient `Closes #12`.
4. **Fusion en squash** : le titre de la PR devient le commit sur `main`.
5. **Release automatique** : release-please met à jour une PR « chore: release x.y.z » avec le
   CHANGELOG. La fusionner crée le tag, la release GitHub, puis l'installateur et le serveur
   Windows y sont attachés ; macOS, Linux et l'image Docker s'ajoutent à la main (ci-dessous).
   Prérequis : **Settings → Actions → General → Workflow permissions → « Allow GitHub Actions
   to create and approve pull requests »**, sans quoi release-please ne peut pas ouvrir sa PR.
   La première version est `0.1.0` (`initial-version` dans `release-please-config.json`).
   Les tags sont de la forme `v0.2.0` (`include-component-in-tag: false`). La v0.1.0 a été
   publiée sous le tag `loginu-v0.1.0` : `bootstrap-sha` (commit de cette release) indique à
   release-please où reprendre tant qu'aucun tag `vX.Y.Z` n'existe. Il est sans effet ensuite.

| Préfixe du titre                 | Effet sur la version (avant 1.0) | Section du CHANGELOG |
| -------------------------------- | -------------------------------- | -------------------- |
| `feat: …`                        | 0.1.0 → 0.2.0                    | ✨ Nouveautés        |
| `fix: …`, `perf: …`              | 0.1.0 → 0.1.1                    | 🐛 / ⚡              |
| `feat!: …` ou `BREAKING CHANGE:` | 0.1.0 → 0.2.0 (1.0 ensuite)      |                      |
| `docs:`, `refactor:`, `build:`   | 0.1.0 → 0.1.1                    | 📚 / ♻️ / 📦         |
| `ci:`, `test:`, `chore:`         | aucune release à elles seules    | masquées             |

release-please propose une release dès qu'un commit apparaît dans le CHANGELOG : seules les
sections masquées (`"hidden": true` dans `release-please-config.json`) n'en déclenchent pas.
Une PR de release ouverte pour un simple `docs:` ou `build:` peut attendre : elle se met à jour
à chaque commit sur `main`. Pour une PR qui ne doit pas figurer au CHANGELOG, préférer `chore:`.

## Mise en place (une seule fois)

### 1. Réglages du dépôt

- **Settings → General → Pull Requests** : n'autoriser que **Squash merging**, avec « Default
  commit message : Pull request title ». Cocher « Automatically delete head branches ».
- **Settings → Actions → General → Workflow permissions** : « Read and write permissions » et
  cocher **« Allow GitHub Actions to create and approve pull requests »** (indispensable à
  release-please).
- **Settings → Branches** : ne pas exiger de checks de la CI pour fusionner. Ni les commits
  ni les PR ne la lancent (minutes Actions comptées) : les vérifications se font en local, et
  la CI se lance à la main au besoin : _Actions → CI → Run workflow_, en cochant les systèmes.
  Seul le workflow Release tourne de lui-même, sur `main` (release-please, installateurs).

### Secret `BESTIAIRE_TOKEN` (kit du Bestiaire)

La CI et les releases lisent le sous-module privé `vendor/bestiaire` (moteur d'analyse
`bestiaire-logparse`, rendu `@bestiaire/log-render`). Créer un jeton à grain fin
(**Settings → Developer settings → Fine-grained tokens**) limité au dépôt
`MrBiggleux/bestiaire`, permission **Contents : Read-only**, puis l'enregistrer dans ce dépôt :
**Settings → Secrets and variables → Actions → New repository secret**, nom
`BESTIAIRE_TOKEN`. Sans lui, `actions/checkout` échoue sur le sous-module.

### 2. Labels

Ils sont décrits dans [`.github/labels.yml`](../.github/labels.yml) et synchronisés par le
workflow « Labels » à chaque modification sur `main` (ou à la main : _Actions → Labels → Run workflow_).

### 3. Projet (GitHub Projects)

1. Sur votre profil : **Projects → New project → Board**, nommé « Loginu ».
2. Colonnes (champ _Status_) : `Backlog`, `Prêt`, `En cours`, `En revue`, `Terminé`.
3. Ajouter les champs :
   - **Version** (_Iteration_ ou _Single select_ : `0.2`, `0.3`…) pour planifier les versions ;
   - **Priorité** (_Single select_) si vous préférez ce champ aux labels ;
   - **Taille** (_Single select_ : S, M, L).
4. **Workflows** du projet (menu `⋯` → Workflows) :
   - _Auto-add to project_ : filtre `repo:MrBiggleux/loginu is:issue,pr is:open` ;
   - _Item closed_ → Status `Terminé` ; _Pull request merged_ → Status `Terminé` ;
   - _Item added to project_ → Status `Backlog`.
5. Vues conseillées : **Tableau** par Status, **Feuille** groupée par Version, **Roadmap**
   sur le champ Version.

### 4. Jalons (milestones)

Créez un jalon par version visée (**Issues → Milestones → New milestone** : `v0.2.0`,
`v0.3.0`…) et rattachez-y les issues. Le pourcentage d'avancement d'une version est alors
visible d'un coup d'œil.

## Compléter une release, ou construire sans publier

_Actions → Release → Run workflow_, en cochant les systèmes voulus (Windows, macOS, Linux,
image Docker) :

- avec un **tag** (`v0.3.0`) : l'installateur et le serveur de chaque système coché sont
  attachés à cette release existante, et l'image Docker est publiée sur GHCR ;
- **sans tag** : rien n'est publié, les fichiers construits restent dans les artefacts du
  workflow.
