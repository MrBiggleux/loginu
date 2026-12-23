<p align="center">
  <img src="public/loginu.svg" width="88" alt="Loginu" />
</p>

<h1 align="center">Loginu</h1>

<p align="center">
  Lecteur de logs rapide et multiplateforme (Windows, macOS, Linux), avec suivi en temps réel,<br/>
  vues multi-sources, filtres par colonne, colonnes regex et mise en forme conditionnelle.
</p>

<p align="center"><sub>
  <em>Log</em> + <em>inu</em> (犬, chien) : un shiba détective qui suit la piste dans vos logs.
  Anciennement <strong>Loggy</strong>.
</sub></p>

<p align="center">
  <a href="https://github.com/MrBiggleux/loginu/actions/workflows/ci.yml"><img src="https://github.com/MrBiggleux/loginu/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/MrBiggleux/loginu/releases"><img src="https://img.shields.io/github/v/release/MrBiggleux/loginu?include_prereleases&label=version" alt="Version" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>Français</strong>
</p>

---

## Fonctionnalités

- **Rapide** : moteur en Rust, lecture incrémentale et traitements parallélisés ; l'interface
  n'affiche que les lignes visibles. Ordre de grandeur : ~150 Mo/s au chargement, recherche
  sur 3 millions de lignes en ~0,2 s (mesures et banc d'essai : [docs/PERFORMANCE.md](docs/PERFORMANCE.md)).
- **Rafraîchissement automatique** : seuls les octets ajoutés sont relus ; rotation et troncature
  des fichiers détectées. Défilement automatique optionnel, pause par vue.
- **Suivi de dossiers** : suivez un dossier (motifs `*.log;*.txt`, sous-dossiers en option) ;
  les fichiers qui y apparaissent (rotation, un fichier par jour…) sont ajoutés automatiquement
  à la vue, avec leur format détecté. Glisser un dossier dans la fenêtre le suit.
- **Logs par URL** (application de bureau) : « Ouvrir une URL » (Ctrl+L, globe de la barre
  de titre) télécharge un log servi en HTTP(S), détecte son format et le suit comme un
  fichier : relu toutes les 5 s, seule la fin est redemandée quand le serveur accepte les
  requêtes `Range` ; un document remplacé est relu en entier. Un serveur qui ignore `Range`
  renvoie tout le document : il est alors relu moins souvent (selon sa taille, et de plus en
  plus rarement, jusqu'à 1 min, tant qu'il ne change pas). Serveur qui demande de se
  connecter (Bamboo, Jenkins, GitLab…) : jeton personnel ou identifiant et mot de passe,
  gardés dans le trousseau du système pour cet hôte, jamais dans l'adresse.
- **Vues multi-sources** : ouvrez plusieurs fichiers ensemble (formats différents compris), ils
  sont fusionnés et triés par heure. Un clic droit ou le panneau de détail filtrent
  **±5 s / ±30 s / ±2 min autour d'un évènement** sur toutes les sources. Un décalage horaire
  par source corrige les horloges ou fuseaux différents.
- **Formats détectés automatiquement** :
  - texte découpé par regex : log4j/logback, log4net, console ASP.NET Core (message en retrait,
    portées `=>`, niveaux `info`/`fail`…), ERRORLOG de SQL Server (n° d'erreur et gravité en
    colonnes), Spring Boot, Python `logging`, Serilog, NLog, accès HTTP, erreurs Nginx et
    Apache, PostgreSQL (DETAIL, HINT, STATEMENT rattachés), MySQL 8, CBS / DISM (Windows),
    syslog BSD… ;
  - fichiers en UTF-8, en UTF-16 (repéré par son BOM, comme le ERRORLOG de SQL Server) ou en
    Windows-1252 (anciennes applications Windows : chaque ligne qui n'est pas de l'UTF-8 valide
    est lue en Windows-1252) ;
  - **log4j / log4net XML** (`<log4j:event>`), propriétés comprises (`log4net:HostName`, `correlationId`…) ;
  - **JSON, un évènement par ligne** (ou par objet indenté sur plusieurs lignes, qui commence
    par une ligne `{` seule) : Serilog CLEF (`@t`, `@mt`…), Serilog.Sinks.Http, pino et bunyan
    (niveaux numériques), GELF (Graylog), **Docker json-file** (la ligne de l'application,
    souvent elle-même en JSON ou en logfmt, est décodée ; les lignes coupées au-delà de 16 Ko
    sont recollées), **journald** (`journalctl -o json`, `-o json-pretty` ou `-o json-seq` :
    priorité, programme, unité systemd ; ajouter `--all` pour garder les champs de plus de
    4 Ko) ; les autres clés deviennent des propriétés ;
  - **journalctl -o short-iso** (et `short-iso-precise`), et les fichiers rsyslog à date ISO :
    `date hôte programme[pid]: message`, lignes de suite et marqueurs `-- Boot … --`
    compris ; le niveau est lu en tête du message quand il y figure (`fail: …`, `[WARN] …`) ;
  - **export du journal systemd** (`journalctl -o export`, le format de
    `systemd-journal-remote`) : mêmes colonnes que journald en JSON, champs binaires compris
    (message sur plusieurs lignes, couleurs ANSI retirées) ;
  - **Kubernetes CRI** (containerd, CRI-O : `horodatage stdout F …`, lignes partielles
    recollées, contenu JSON ou logfmt décodé) et **logfmt** (`time=… level=info msg="…"`) ;
  - **W3C étendu** : IIS (niveau déduit du code HTTP), HTTPERR (raison du rejet) et pare-feu
    Windows (`pfirewall.log` : heures locales, connexions bloquées en avertissement) ;
  - **Syslog RFC 5424** (`<165>1 2026-10-19T09:41:02Z hôte app …`) : niveau et facility déduits
    de la priorité, données structurées `[id param="valeur"]` en colonnes `id:param` (un
    `traceId` y est reconnu par la corrélation) ;
  - **Exception Management .NET** (blocs `------- Exception Log Entry -------`) ;
  - **profils CPU** : speedscope (`dotnet-trace convert --format speedscope`, py-spy, rbspy),
    Chrome trace (`traceEvents`) et profil V8 (`.cpuprofile`, `node --cpu-prof`). Les piles
    sont cumulées par fenêtre de 100 ms et par thread, et s'affichent dans le panneau Profil
    (flame graph, arbre d'appels) ; un profil daté se place sur la chronologie.
  - **traces réseau des navigateurs (HAR)** : l'export de l'onglet Réseau des DevTools
    (Chrome, Edge, Firefox, Safari), de Fiddler ou de Playwright ; une requête par ligne,
    avec sa durée, son statut (4xx en avertissement, 5xx et requêtes bloquées en erreur), ses
    en-têtes, ses étapes et ses corps texte. Un `traceparent` ou un `X-Correlation-Id` la
    relie aux logs du serveur.
- **Onglets et panneaux ancrables** : un bouton **+** ouvre un onglet vide à remplir
  (double-clic pour le renommer, clic droit pour son menu). Les onglets se réordonnent par
  glisser-déposer et se rangent dans des **groupes d'onglets** nommés et colorés, repliables,
  comme dans Chrome ou Edge. Les panneaux (Sources, Détail, Statistiques, Trace) s'ancrent à gauche, à
  droite, sous la grille ou en bas de la fenêtre (toute la largeur, comme dans Visual Studio)
  par glisser-déposer : en onglet d'un autre panneau, ou superposés dans une même
  zone (par exemple Détail et Statistiques l'un au-dessus de l'autre à droite). Ils se
  redimensionnent sans limite fixe (la grille garde de quoi rester lisible) et se replient ; la
  disposition est mémorisée. Le **mode focus** (⇧⌘F /
  Ctrl+Maj+F, ou le bouton de la barre d'outils) affiche la liste des évènements seule sur
  toute la fenêtre ; Échap ou le même bouton ramène la disposition.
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
- **Sélection multiple et export** : Maj + clic sélectionne une plage, ⌘ / Ctrl + clic ajoute
  ou retire une ligne (Maj + flèches, ⌘A / Ctrl+A) ; ⌘C / Ctrl+C copie le texte complet des
  évènements. La vue filtrée, ou les lignes sélectionnées, s'exporte en texte brut ou en CSV
  (colonnes affichées, lisible par Excel).
- **Identifiants de corrélation** : un clic droit sur une valeur → « Suivre cet identifiant »
  filtre les évènements de toutes les sources qui la contiennent (propriétés comprises). Les
  colonnes équivalentes (`correlationId`, `X-Correlation-Id`, `traceId`…, réglables) sont
  réunies dans une colonne « Corrélation », et le détail d'un évènement liste les autres
  évènements de même identifiant avec leur décalage dans le temps.
- **Réception de logs par le réseau** (réglages → Réception réseau) : HTTP `POST /ingest`
  (JSON, lignes JSON, tableaux) et `/api/events/raw`, compatible avec le sink Seq de Serilog
  (port 5341 par défaut) ; UDP en log4j XML (log4net `UdpAppender`, NLog) ; **syslog** en UDP
  et en TCP sur le même port (514 par défaut ; RFC 5424 et RFC 3164 : rsyslog, syslog-ng,
  équipements réseau, serveurs Linux). Chaque émetteur devient un flux, ouvert dans une vue
  comme un fichier et fusionnable avec des fichiers locaux ; mémoire bornée par flux.
- **Traces et logs OpenTelemetry** (OTLP/HTTP, port 4318, protobuf ou JSON) : une
  application .NET avec `AddOtlpExporter` envoie ses requêtes, appels HTTP, requêtes SQL et
  logs à Loginu, un flux par service. Chaque span devient un évènement avec sa durée (barre
  et unité lisible, filtre « > 500 ms »), son statut et son `traceId`, relié aux logs par la
  corrélation ; règles « Spans lents » et « Erreurs HTTP » intégrées. Le panneau **Trace**
  montre la cascade d'une requête : spans imbriqués sur une ligne de temps, logs à leur
  instant, chemin critique, zoom. Le panneau **Profil** cumule les spans de la période et des
  filtres de la vue : flame graph (zoom, recherche, couleurs par type ou par service), arbre
  d'appels (temps total, temps propre, p95) et statistiques par endpoint (moyenne, p50, p95,
  erreurs, requêtes les plus lentes). Voir [docs/OPENTELEMETRY.md](docs/OPENTELEMETRY.md).
- **Profileur .NET en direct** : le compagnon `loginu-dotnet` ([dotnet/](dotnet/README.md))
  s'attache à une application .NET sans la redémarrer (EventPipe, sans droits
  d'administrateur) et envoie ses piles d'appels à Loginu ; le panneau Profil en montre le flame
  graph, à côté des logs et des traces de la même période. Lancé depuis Loginu (**Profiler
  .NET**) ou en ligne de commande vers un `loginu-server`.
- **Requêtes SQL d'Entity Framework, sans modifier l'application** : l'assistant
  **Application .NET** lance une application .NET 6+ (projet, DLL ou exécutable) avec le
  startup hook livré avec Loginu — ses requêtes EF Core et EF6, sa sortie console et, au besoin,
  son profil CPU arrivent dans des flux —, donne les variables d'environnement à poser pour
  Visual Studio, IIS ou un service, et installe l'intercepteur EF6 d'une application .NET
  Framework (deux DLL sans dépendance, déclarées dans son `web.config`, avec sauvegarde). Loginu
  exécute lui-même les commandes du compagnon `loginu-dotnet`, livré avec l'application. Dans le
  code, les bibliothèques `Loginu.EntityFrameworkCore` et `Loginu.EntityFramework6`
  ([dotnet/](dotnet/README.md)) font de même. Chaque requête porte son SQL, ses paramètres
  (masquables), sa durée, ses lignes, son erreur et son `traceId` ; requêtes lentes mises en
  évidence, SQL mis en forme et coloré dans le panneau Détail.
- **Requêtes SQL des logs** : une requête est reconnue dans les évènements SQL et dans les
  messages ordinaires (`Executing command: SELECT …`, paramètres d'EF Core puis requête,
  Hibernate) ; le panneau Détail la met en forme, la copie avec ou sans les valeurs de ses
  paramètres, et l'**exécute** sur SQL Server, PostgreSQL ou Oracle (connexions dans Réglages →
  Bases de données, `loginu-dotnet sql`, pilotes managés) : paramètres préremplis, transaction
  annulée par défaut, résultats copiables pour un tableur.
- **Aides IA, facultatives** (désactivées par défaut, Réglages → IA) : **expliquer** un
  évènement (panneau Détail), **chercher en langage naturel** (« les erreurs de PaymentService
  depuis 9 h, sauf les timeouts » → filtres vérifiés, à appliquer), **analyser** une sélection
  ou les erreurs de la vue (résumé, chronologie, cause probable, pistes, puis questions). Avec
  Claude, ChatGPT, Gemini (clé d'API au trousseau), GitHub Copilot (sa CLI) ou un modèle local
  (LM Studio, Ollama) ; secrets masqués avant l'envoi. Voir [docs/AI.md](docs/AI.md).
- **Espaces de travail** : les onglets (sources, formats, décalages, filtres, regroupement,
  groupes d'onglets) sont rouverts au démarrage, et s'enregistrent dans un fichier
  `.loginu.json` (⌘S / Ctrl+S) aux chemins relatifs, à partager avec l'équipe. Dès qu'un
  espace de travail a été enregistré, l'accueil s'affiche au démarrage : d'un côté, l'ouverture
  de fichiers ou d'un dossier ; de l'autre, les espaces de travail et la dernière session, les
  favoris, puis les fichiers récents (ceux qui n'existent plus sont signalés). Une étoile met un
  fichier, un dossier ou un espace de travail en favori : il n'est jamais retiré de l'accueil.
  Une ouverture longue affiche son avancement et s'annule (bouton **Annuler** ou Échap) :
  les onglets déjà rouverts restent, la surveillance des vues ouvertes continue.
- **Filtres** par colonne (contient, égal, regex, liste de valeurs, comparaisons…), recherche
  plein texte ou regex avec surlignage, puces de niveau avec compteurs. Les niveaux de tous
  les formats sont harmonisés (TRACE, DEBUG, INFO, WARN, ERROR, FATAL) : `INF`, `Information`,
  `info` ou `fail` se filtrent et se comptent ensemble ; le texte garde le nom d'origine.
- **Menus contextuels** sur les cellules (filtrer, exclure, fenêtre de temps, suivre un
  identifiant, copier, grouper) et sur les en-têtes de colonnes (filtrer, grouper, ajuster la
  largeur au contenu — aussi par double-clic sur le bord —, masquer ou réafficher une colonne).
- **Colonnes regex** : extrayez une valeur (utilisateur, durée, identifiant…) de l'évènement
  complet ou d'une autre colonne, puis filtrez dessus.
- **Mise en forme conditionnelle** : couleur, fond, barre latérale, gras, italique, barré,
  atténué ; sur la ligne ou la cellule, selon une condition sur une colonne.
- **Thèmes complets** : Loginu, Darcula et IntelliJ (JetBrains), One Dark, Nord, Solarized et
  GitHub, en clair et en sombre (surfaces, texte, niveaux, coloration syntaxique) ; mode
  système, clair ou sombre, avec un thème de chaque famille au choix ; couleur d'accent
  (par défaut la sarcelle de l'icône), densité, police, taille.
- **Contraste élevé** (accessibilité) : un thème clair et un thème sombre aux contrastes
  WCAG AAA (texte, niveaux, coloration syntaxique), bordures et focus clavier marqués ; choisis
  aussi d'eux-mêmes quand Windows ou macOS demande plus de contraste (réglage désactivable).
- **Coloration syntaxique** du panneau Détail : JSON, piles d'appels .NET, Java, JavaScript et
  Python (cadres des bibliothèques atténués, méthodes de l'application en évidence),
  exceptions, niveaux, dates, GUID, nombres, chemins et URL — une passe linéaire, bornée, sans
  effet sur la grille.
- **Raccourcis clavier adaptés au système** : ⌘ sur macOS (⌘O, ⌘T, ⌘F, ⌘,), Ctrl sous
  Windows et Linux.
- **Multilingue** : français et anglais (langue du système par défaut, choix dans les
  réglages) ; ajouter une langue se résume à un fichier de traductions.
- **Aide intégrée** (F1, ou « ? » dans la barre de titre) : prise en main, raccourcis, et un
  guide par technologie pour envoyer ses logs à Loginu (Serilog, ILogger, OpenTelemetry,
  NLog, log4net, Java, Node.js, Python, syslog, journald, Docker, Kubernetes, IIS, SQL
  Server), avec des extraits à copier qui reprennent les ports réglés.

## Installation

Téléchargez l'installateur de votre système dans les
[releases](https://github.com/MrBiggleux/loginu/releases) (`.msi`/`.exe`, `.dmg`, `.deb`/`.rpm`/`.AppImage`).

> Sous macOS (Apple Silicon), l'application est signée et notarisée par Apple après la version
> 0.5.0 ; jusqu'à la 0.5.0, autorisez son premier lancement dans **Réglages Système ›
> Confidentialité et sécurité › Ouvrir quand même**. Les installateurs Windows ne sont pas encore
> signés : SmartScreen affichera un avertissement à la première ouverture.

**Mises à jour** : à partir de la 0.6.0, l'application de bureau recherche une nouvelle version
au lancement puis toutes les six heures (**Réglages › Mises à jour** ; `LOGINU_UPDATES=off` les
coupe pour tout un poste), montre ses notes dans la langue de l'interface, la télécharge, vérifie
sa signature et l'installe au redémarrage — Windows (NSIS ou MSI), macOS, AppImage Linux, `.deb`
et `.rpm` (ces deux derniers demandent le mot de passe administrateur). Les versions jusqu'à la
0.5.0 n'ont pas de mise à jour automatique : installer la 0.6.0 une fois à la main. Le serveur
Loginu se met à jour par son image Docker ou son archive.

## Serveur Loginu (interface web)

`loginu-server` publie Loginu sur un serveur (VM, conteneur) : l'équipe le consulte depuis un
navigateur, sans installer l'application. Il lit les fichiers des dossiers autorisés, reçoit
les logs envoyés par les applications (mêmes points d'entrée que l'application de bureau) et
pousse les nouvelles lignes en direct.

```bash
# HTTP sur un port choisi, fichiers de /var/log, accès protégé par un jeton
loginu-server --listen 0.0.0.0:8080 --root /var/log --token "$LOGINU_TOKEN"

# HTTPS (certificat et clé PEM), réception UDP log4j XML et syslog (UDP et TCP) en plus
loginu-server --listen 0.0.0.0:8443 --tls-cert cert.pem --tls-key key.pem \
  --root /var/log --token "$LOGINU_TOKEN" --udp 0.0.0.0:7071 --syslog 0.0.0.0:514

# Docker : les logs à lire sont montés dans /logs ; syslog reçu sur 5514, publié sur 514
docker run -p 8080:8080 -p 514:5514/udp -p 514:5514/tcp -v /var/log:/logs:ro \
  -e LOGINU_TOKEN=… ghcr.io/mrbiggleux/loginu-server

# Côté serveurs Linux (rsyslog, /etc/rsyslog.d/loginu.conf) : @@ en TCP, @ en UDP
*.* @@serveur-loginu:514
```

- **Écoute** : `--listen adresse:port` (`127.0.0.1:8080` par défaut) ; HTTPS avec
  `--tls-cert` et `--tls-key`, HTTP sinon.
- **Accès** : seuls les dossiers `--root` sont lisibles (navigateur de fichiers du serveur à
  la place des dialogues) ; avec `--token`, l'interface (`https://serveur/?token=…`), l'API
  et la réception HTTP exigent le jeton (`Authorization: Bearer`, ou `X-Seq-ApiKey` pour
  Serilog). UDP et syslog n'ont pas d'authentification (le protocole n'en prévoit pas) : à
  réserver à un réseau de confiance ou à protéger par le pare-feu.
- **OpenTelemetry** : `POST /v1/traces` et `POST /v1/logs` sur le port principal, avec le
  jeton (`OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <jeton>`).
- **Syslog** : `--syslog adresse:port` écoute en UDP et en TCP (découpage RFC 6587 :
  comptage d'octets ou fin de ligne). Un port inférieur à 1024 (514) demande des droits
  d'administrateur hors conteneur.
- Chaque option a sa variable d'environnement (`LOGINU_LISTEN`, `LOGINU_ROOTS`, `LOGINU_TOKEN`…) :
  `loginu-server --help`. Les archives par système (exécutable + interface) sont attachées aux
  releases.
- **Venant de Loggy (≤ 0.2)** : tout porte désormais le nom Loginu (`loginu-server`,
  `loginu-dotnet`, `LOGINU_*`, `.loginu.json`, `Loginu.*` en .NET). Les anciens noms restent
  compris : variables `LOGGY_*` (le serveur signale celles à renommer), option `--loggy`,
  espaces de travail `.loggy.json`, intercepteur EF6 installé par Loggy (remplacé par
  `loginu-dotnet ef6 install`, retiré par `uninstall`). Réglages et données de l'application
  sont gardés.

## Développement

Prérequis : [Node.js 22+](https://nodejs.org), [Rust](https://rustup.rs) (via rustup), et les
[dépendances système de Tauri](https://tauri.app/start/prerequisites/) : sous Windows, les
« Build Tools for Visual Studio » (charge de travail « Développement Desktop en C++ ») et
WebView2 ; Xcode CLT sous macOS ; `libwebkit2gtk-4.1-dev` sous Linux.

La version de Rust est fixée par [`rust-toolchain.toml`](rust-toolchain.toml) : rustup
l'installe tout seul au premier lancement. `npm run app` vérifie d'abord les prérequis
(`npm run doctor`) et indique quoi faire s'il en manque un. Par exemple, avec un rustup
installé par winget sans toolchain : `rustup default stable`.

Le moteur d'analyse et le rendu des logs viennent du kit du Bestiaire, en sous-module
(`vendor/bestiaire`, dépôt public [`MrBiggleux/bestiaire`](https://github.com/MrBiggleux/bestiaire)) : cloner avec
`git clone --recurse-submodules`, ou après un clone `git submodule update --init`.

```bash
npm install
npm run app          # application de bureau, rechargement à chaud
npm run dev          # interface seule dans le navigateur, avec un moteur de démonstration
npm run gen:log -- samples/live.log 5   # écrit 5 lignes/s pour tester le suivi
npm run app:build    # installateur pour le système courant
```

Vérifications (à lancer avant de pousser ; la CI les relance sur chaque pull request, sous
Windows, Linux et macOS) :

```bash
npm run lint && npm run typecheck && npm test
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
dotnet test dotnet/Loginu.sln   # compagnons .NET (SDK .NET 10)
```

Mesurer le moteur sur vos propres fichiers, sans interface :

```bash
cargo run --release -p loginu-core --example inspect -- app.log iis.log events.xml
```

Le dossier [`samples/`](samples) contient un exemple de chaque format.

### Notes de version

`CHANGELOG.md`, en anglais, est écrit par release-please à partir des messages de commit et des
titres de pull request (Conventional Commits) : c'est le texte des releases GitHub et du site du
Bestiaire. L'application montre les notes dans la langue de l'utilisateur, traduites dans
[`src/help/changelog/fr.md`](src/help/changelog/fr.md) (mêmes versions, sections et éléments
dans le même ordre, vérifié par `src/lib/releaseNotes.test.ts`) ; une version pas encore
traduite s'affiche en anglais. Un changement visible demande donc une ligne dans
`CHANGELOG.md` (son titre `feat:`, `fix:`…) et dans `src/help/changelog/fr.md`.

Les liens vers les issues, pull requests et commits des versions jusqu'à la 0.4.0 mènent à
`MrBiggleux/loginu-archive`, le dépôt qui garde l'historique d'avant la publication de Loginu
(les tags ont été gardés : les liens de comparaison n'ont pas changé).

### Publier une version soi-même (site du Bestiaire)

Sans compilation sur GitHub Actions : `npm run publication` compile
les installateurs sur ce poste et prépare le dossier attendu par le site du Bestiaire
(`public/telechargements/loginu/`) ; `--release` les publie aussi sur GitHub.

```sh
npm run publication                                  # version de package.json
npm run publication -- --version 0.5.0-beta.1        # préversion
npm run publication -- --release                     # + release GitHub, puis le site se republie
npm run publication -- --sortie ../bestiaire/public/telechargements/loginu
npm run publication -- --notes-seules
```

- **Résultat** : `publication/<version>/notes.md` et les installateurs (`*-setup.exe`,
  `*.msi`, `*.dmg`, `*.AppImage`, `*.deb`, `*.rpm`), plus `publication/historique.json`, les
  notes de toutes les versions publiées au format du site (complété à chaque publication,
  versions de `CHANGELOG.md` comprises).
- **Notes** : section de la version dans `CHANGELOG.md` s'il existe, sinon commits
  (Conventional Commits) depuis le tag précédent, rangés comme le changelog des autres
  applications (✨ Nouveautés, 🐛 Corrections… : titres du script commun à la suite).
- **Version** : `--version` est écrite le temps de la compilation dans `package.json` et
  `Cargo.toml` (version vue par l'interface et par le moteur), puis ces fichiers sont remis en
  l'état, même après une erreur ou un Ctrl+C.
- **Signatures** : avec la clé privée des mises à jour (`TAURI_SIGNING_PRIVATE_KEY_PATH`, son
  chemin, ou `TAURI_SIGNING_PRIVATE_KEY`, son contenu, et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`),
  chaque installateur reçoit son `.sig`, publié à côté ; sans clé, simple avertissement. Aucun
  `latest.json` n'est écrit : les copies installées ne se voient pas proposer une release publiée
  ainsi et, tant qu'elle est la plus récente, les mises à jour automatiques restent muettes.
  Préférer le workflow Release pour toute version destinée aux installations existantes.
- **Systèmes** : chaque poste ne produit que ses installateurs ; compiler sur chaque système
  puis réunir les dossiers (un dossier existant est complété). Une préversion non numérique
  (`-beta.1`) n'a pas d'installateur MSI : WiX la refuse, seul l'installateur NSIS est produit.
- **`--release`** (GitHub CLI `gh` connecté, commit déjà poussé) : release créée avec les
  installateurs et les notes (préversion si la version en est une), ou installateurs ajoutés
  à une release existante ; le site du Bestiaire est prévenu et se republie (`--sans-site`
  pour s'en passer). Depuis que le dépôt est public, chaque release est compilée sur Actions et
  cette publication est facultative. Avec la variable de dépôt `PUBLICATION_LOCALE` (non définie) à `true` (Settings → Secrets and variables → Actions → Variables), la release créée par release-please n'est plus compilée sur Actions : `npm run publication -- --release` lui ajoute les installateurs compilés sur le poste (le serveur se publie alors par une exécution manuelle) ; les exécutions manuelles du workflow restent possibles.
- `--sans-compilation` reprend les installateurs déjà compilés ; réglages propres à
  l'application dans la section `publication` de `package.json` ;
  `npm run publication -- -h` pour tout le détail. Script commun aux applications de la
  suite (repris de Datanuki).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) : moteur Rust, couche Tauri, serveur, interface React.
- [Organisation GitHub](docs/GITHUB.md) : issues, Projects, versions et releases.
- [Signature macOS](docs/SIGNATURE.md) : certificat, notarisation, secrets.
- [OpenTelemetry](docs/OPENTELEMETRY.md) : traces et logs des applications .NET.
- [Aides IA](docs/AI.md) : fournisseurs, ce qui est envoyé, secrets masqués, poste géré.
- [Astuces React](docs/REACT.md) : les notions React utilisées dans le code, pour progresser.
- [Contribuer](CONTRIBUTING.fr.md) · [Sécurité](SECURITY.fr.md)

## Licence

[GNU GPL v3.0 ou ultérieure](LICENSE) (`GPL-3.0-or-later`), © 2026 MrBiggleux. Loginu peut être
utilisé, étudié, modifié et redistribué ; une version modifiée distribuée doit l'être sous la
même licence, avec son code source. Les versions jusqu'à la 0.4.0 ont été publiées sous licence
MIT.

Les bibliothèques et le compagnon .NET de [`dotnet/`](dotnet/) (`Loginu.Sql`,
`Loginu.EntityFrameworkCore`, `Loginu.EntityFramework6`, le startup hook et `loginu-dotnet`)
restent sous [licence MIT](dotnet/LICENSE) : ils s'exécutent dans vos propres applications, qui
gardent leur licence.
