<p align="center">
  <img src="public/loggy.svg" width="88" alt="Loggy" />
</p>

<h1 align="center">Loggy</h1>

<p align="center">
  Lecteur de logs rapide et multiplateforme (Windows, macOS, Linux), avec suivi en temps réel,<br/>
  vues multi-sources, filtres par colonne, colonnes regex et mise en forme conditionnelle.
</p>

<p align="center">
  <a href="https://github.com/MrBiggleux/loggy/actions/workflows/ci.yml"><img src="https://github.com/MrBiggleux/loggy/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/MrBiggleux/loggy/releases"><img src="https://img.shields.io/github/v/release/MrBiggleux/loggy?include_prereleases&label=version" alt="Version" /></a>
</p>

---

## Fonctionnalités

- **Rapide** : moteur en Rust, lecture incrémentale et traitements parallélisés ; l'interface
  n'affiche que les lignes visibles. Ordre de grandeur : ~150 Mo/s au chargement, recherche
  sur 3 millions de lignes en ~0,2 s.
- **Rafraîchissement automatique** : seuls les octets ajoutés sont relus ; rotation et troncature
  des fichiers détectées. Défilement automatique optionnel, pause par vue.
- **Suivi de dossiers** : suivez un dossier (motifs `*.log;*.txt`, sous-dossiers en option) ;
  les fichiers qui y apparaissent (rotation, un fichier par jour…) sont ajoutés automatiquement
  à la vue, avec leur format détecté. Glisser un dossier dans la fenêtre le suit.
- **Vues multi-sources** : ouvrez plusieurs fichiers ensemble (formats différents compris), ils
  sont fusionnés et triés par heure. Un clic droit ou le panneau de détail filtrent
  **±5 s / ±30 s / ±2 min autour d'un évènement** sur toutes les sources. Un décalage horaire
  par source corrige les horloges ou fuseaux différents.
- **Formats détectés automatiquement** :
  - texte découpé par regex : log4j/logback, console .NET, Python, Serilog, NLog, accès HTTP, syslog… ;
  - **log4j / log4net XML** (`<log4j:event>`), propriétés comprises (`log4net:HostName`, `correlationId`…) ;
  - **IIS / W3C étendu** (`#Fields:`, heures UTC, niveau déduit du code HTTP) ;
  - **Exception Management .NET** (blocs `------- Exception Log Entry -------`).
- **Onglets et panneaux ancrables** : un bouton **+** ouvre un onglet vide à remplir
  (double-clic pour le renommer, clic droit pour son menu). Les onglets se réordonnent par
  glisser-déposer et se rangent dans des **groupes d'onglets** nommés et colorés, repliables,
  comme dans Chrome ou Edge. Les panneaux (Sources, Détail, Statistiques) s'ancrent à gauche, à droite
  ou en bas par glisser-déposer, se redimensionnent et se replient ; la disposition est
  mémorisée.
- **Panneau Sources** : fichiers de la vue groupés par format, ajout/retrait, format et
  décalage horaire par fichier, masquage d'une source ou de **tout un format (filtre par parser)**.
- **Panneau Statistiques** : chiffres clés de la vue filtrée (évènements, erreurs,
  avertissements, période), **chronologie** des évènements (un clic ou un glisser filtre la
  période), répartition par niveau, par source et valeurs les plus fréquentes d'une colonne.
- **Évènements multi-lignes** : piles d'appels et messages longs rattachés à leur évènement.
- **Chronologie au-dessus de la grille** : histogramme des évènements (erreurs et
  avertissements en évidence) ; un glisser filtre la période et la chronologie se recentre
  dessus. Masquable depuis la barre d'outils.
- **Regroupement des entrées** selon une colonne (niveau, source, logger…) : groupes
  repliables avec leur nombre d'évènements, triés par nombre, valeur ou première apparition ;
  ils suivent les filtres et les nouvelles lignes.
- **Filtres** par colonne (contient, égal, regex, liste de valeurs, comparaisons…), recherche
  plein texte ou regex avec surlignage, puces de niveau avec compteurs.
- **Colonnes regex** : extrayez une valeur (utilisateur, durée, identifiant…) de l'évènement
  complet ou d'une autre colonne, puis filtrez dessus.
- **Mise en forme conditionnelle** : couleur, fond, barre latérale, gras, italique, barré,
  atténué ; sur la ligne ou la cellule, selon une condition sur une colonne.
- **Personnalisable** : thème clair/sombre/système, couleur d'accent, densité, police, taille.
- **Raccourcis clavier adaptés au système** : ⌘ sur macOS (⌘O, ⌘T, ⌘F, ⌘,), Ctrl sous
  Windows et Linux.
- **Multilingue** : français et anglais (langue du système par défaut, choix dans les
  réglages) ; ajouter une langue se résume à un fichier de traductions.

## Installation

Téléchargez l'installateur de votre système dans les
[releases](https://github.com/MrBiggleux/loggy/releases) (`.msi`/`.exe`, `.dmg`, `.deb`/`.rpm`/`.AppImage`).

> Les binaires ne sont pas encore signés : Windows SmartScreen et macOS Gatekeeper afficheront
> un avertissement à la première ouverture.

## Développement

Prérequis : [Node.js 22+](https://nodejs.org), [Rust stable](https://rustup.rs), et les
[dépendances système de Tauri](https://tauri.app/start/prerequisites/) (WebView2 sous Windows,
Xcode CLT sous macOS, `libwebkit2gtk-4.1-dev` sous Linux).

```bash
npm install
npm run app          # application de bureau, rechargement à chaud
npm run dev          # interface seule dans le navigateur, avec un moteur de démonstration
npm run gen:log -- samples/live.log 5   # écrit 5 lignes/s pour tester le suivi
npm run app:build    # installateur pour le système courant
```

Vérifications (exécutées aussi par la CI) :

```bash
npm run lint && npm run typecheck && npm test
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```

Mesurer le moteur sur vos propres fichiers, sans interface :

```bash
cargo run --release -p loggy-core --example inspect -- app.log iis.log events.xml
```

Le dossier [`samples/`](samples) contient un exemple de chaque format.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) : moteur Rust, couche Tauri, interface React.
- [Organisation GitHub](docs/GITHUB.md) : issues, Projects, versions et releases.
- [Astuces React](docs/REACT.md) : les notions React utilisées dans le code, pour progresser.
- [Contribuer](CONTRIBUTING.md)

## Licence

[MIT](LICENSE)
