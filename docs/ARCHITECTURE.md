# Architecture

```
loginu/
├── crates/loginu-core/   Moteur (Rust pur, sans Tauri) : testable et réutilisable
├── src-tauri/           Application de bureau : commandes et surveillance des fichiers
├── src/                 Interface React + TypeScript (Vite)
├── dotnet/              Compagnons .NET : loginu-dotnet (profileur EventPipe, run, env, ef6), intégrations
├── samples/             Un exemple par format
└── .github/             CI, releases, modèles d'issues
```

## Principe : tout le travail lourd en Rust, l'interface n'affiche que l'écran

L'interface ne reçoit jamais un fichier entier. Elle demande au moteur « les lignes 1 200 à
1 400 de la vue filtrée », par blocs de 200, au fil du défilement (liste virtualisée). La
taille du fichier ne change donc rien au coût de l'affichage.

```
 Interface (React)                       Moteur (Rust)
 ───────────────────                     ─────────────────────────────────────────
 openView([fichiers])  ───────────────▶  View : sources, colonnes, ordre, filtre
 setQuery(recherche, filtres) ────────▶  recalcul parallèle de la vue filtrée
 getRows(début, nombre) ──────────────▶  lignes visibles + surlignages
              ◀──────── "view-updated"   boucle de surveillance (polling)
```

## Moteur (`crates/loginu-core`)

| Module                  | Rôle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parser.rs`             | Configuration d'un format (`ParserConfig`), motif regex ligne à ligne, colonnes regex personnalisées.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `formats.rs`            | Décodeurs structurés : log4j XML (évènements complets uniquement, propriétés découvertes à la volée), W3C (IIS, HTTPERR, pare-feu Windows), lignes JSON (Serilog CLEF, objets aplatis, GELF, niveaux numériques, Docker json-file dont les lignes coupées au-delà de 16 Ko sont recollées par `DockerJoiner`, journald avec ses champs en octets et les séquences JSON RFC 7464 ; objets indentés sur plusieurs lignes assemblés par `JsonJoiner`), syslog RFC 5424 et RFC 3164 avec priorité, logfmt, Kubernetes CRI et export du journal systemd (`JournalExportDecoder`, lu en octets comme log4j : ses champs binaires sont précédés de leur taille). Le contenu d'un conteneur (Docker, CRI) est lu en JSON, en logfmt ou en texte (niveau en tête) par `with_content`, et toutes ces propriétés passent par `decode_props`. |
| `source.rs`             | Un fichier : lecture incrémentale depuis le dernier offset, découpage en évènements (multi-lignes), ligne finale incomplète affichée provisoirement, détection de rotation/troncature.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `time.rs`               | Horodatages → millisecondes UTC (ISO, accès HTTP, syslog, ctime d'Apache, dates .NET `M/d/yyyy h:mm:ss tt` et `dd/MM/yyyy`, epoch ; fuseaux nommés non ambigus : `UTC`, `CEST`, `EST`…). Sans fuseau : heure locale.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `view.rs`               | Une vue : union des colonnes, fusion de plusieurs sources triées par heure (+ décalage par source), vue filtrée incrémentale, lignes, détail, valeurs distinctes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `view.rs` (corrélation) | Colonne unifiée `@correlation` : première valeur non vide des colonnes équivalentes réglées (nom exact, ou propriété en `…:nom`) ; `related()` cherche les évènements de même identifiant dans toute la vue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `group.rs`              | Regroupement de la vue filtrée selon une colonne : positions par groupe, mises à jour par la fin au fil des ajouts, 1 000 groupes au plus (les valeurs rares sont réunies).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `encoding.rs`           | Encodages : UTF-16 repéré par son BOM (ERRORLOG de SQL Server…), transcodé en UTF-8 à la lecture, y compris un caractère coupé entre deux lectures (`encoding_rs`) ; sans BOM, chaque ligne (ou bloc log4j) en UTF-8 si elle est valide, sinon en Windows-1252 (`decode_text`, aussi utilisé pour les paquets UDP).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `level.rs`              | Niveaux harmonisés à la lecture, pour tous les formats : `INF`, `Information`, `info`, `fail`, `W`… deviennent TRACE, DEBUG, INFO, WARN, ERROR ou FATAL (valeur ajoutée, le texte garde le nom d'origine). Même table côté interface : `normalizeLevel` (`src/lib/rules.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `stats.rs`              | Statistiques : histogramme de la vue filtrée (intervalles « ronds » alignés sur l'heure locale, erreurs et avertissements par intervalle).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `export.rs`             | Export de la vue filtrée ou de plages de lignes (`Span`, par groupe dans une vue groupée) : texte brut, ou CSV (BOM UTF-8, séparateur virgule) des colonnes affichées. Écrit par le moteur, sans passer par l'interface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `stream.rs`             | Flux reçus par le réseau : tampons en mémoire bornés, lus par les sources comme des fichiers (`stream://nom`) ; au-delà de la taille maximale, la première moitié est oubliée et les vues repartent de zéro (comme après une rotation).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `remote.rs`             | Logs récupérés par URL (`http(s)://…`) : document téléchargé dans un tampon, lu par les sources comme un fichier, puis suivi par un fil tant qu'une vue le lit (5 s ; seule la fin redemandée avec `Range`, en recouvrant les derniers octets reçus ; document remplacé : les vues repartent de zéro). Le transport HTTP est fourni par l'application (`set_fetcher`, reqwest dans `src-tauri/src/fetch.rs`) ; sans lui (serveur Loginu), les URL sont refusées.                                                                                                                                                                                                                                                                                                                                                                  |
| `folder.rs`             | Dossiers suivis : motifs de noms (`*.log;*.txt`, sans casse), parcours éventuellement récursif, 200 fichiers au plus (les plus récents). La vue les reparcourt toutes les 2 s et ajoute les nouveaux fichiers. « Vider le dossier » (`View::empty_folder`, application de bureau seulement) supprime du disque tous les fichiers du motif, sans limite de nombre.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `error.rs`              | Erreurs structurées (code, sujet, détail), traduites par l'interface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `query.rs`              | Recherche plein texte et filtres compilés une fois (regex), dont la fenêtre de temps `@time`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `sort.rs`               | Tri de la grille selon une colonne (`Query::sort`) : nombres comme des nombres, niveaux par gravité, vides à la fin. Ordre d'affichage à part (`View::sorted`), les lignes reçues y sont insérées à leur rang ; « plus récents en haut » inverse simplement la vue filtrée. Les positions échangées avec l'interface sont des rangs affichés.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `detect.rs`             | Choix automatique du format d'un fichier parmi les profils fournis par l'interface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `flame.rs`              | Profil de la vue : spans cumulés par chemin d'appel (temps total, temps propre, p50 / p95, erreurs) et par endpoint, ou piles échantillonnées (`frames`) ; petits nœuds réunis sous « … »                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cpu_profile.rs`        | Profils CPU importés (speedscope, Chrome trace, `.cpuprofile`) convertis en évènements : une pile repliée par fenêtre de 100 ms et par thread                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `har.rs`                | Traces réseau des navigateurs (HAR) lues en entier : une requête par évènement (statut, durée, en-têtes `request:headers:…`, `traceId` du `traceparent`, corps texte tronqués), dans l'ordre chronologique.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Choix techniques :

- **Un évènement = un `String` + des plages d'octets** (`Span`) pour ses colonnes : pas de copie
  par colonne. Les valeurs synthétisées (niveau par défaut, horodatage lisible, propriétés XML)
  sont ajoutées après le texte lisible, ce qui les rend aussi cherchables.
- **Parallélisme `rayon`** : découpage UTF-8, regex principale, colonnes regex, filtres et
  comptages.
- **Polling plutôt que notifications système** : un `stat` par fichier et par intervalle
  (500 ms par défaut). Fiable sur partages réseau et lors des rotations, coût négligeable.
- **Fusion** : les nouveaux évènements sont ajoutés en fin de vue s'ils sont plus récents ;
  sinon (source en retard), l'ordre est recalculé et l'interface recharge l'écran.

## Réception réseau (`crates/loginu-ingest`)

Serveur axum + tokio, sans dépendance à Tauri (réutilisable par un serveur Loginu) :
`POST /ingest[/{source}]` et `POST /api/events/raw` (API d'ingestion de Seq) normalisent les
envois JSON en une ligne par évènement ; l'écoute UDP range chaque datagramme log4j XML
dans le flux de son application (`log4japp`) ou de son adresse. L'application de bureau
démarre l'écoute selon les réglages (`start_ingest`, `list_streams`…).

Syslog (`syslog.rs`) : UDP (un message par datagramme) et TCP (RFC 6587 : comptage d'octets
ou fin de ligne) sur le même port. Un flux `syslog-<ip>` par émetteur, au format
`Syslog5424` du moteur (RFC 5424, et RFC 3164 précédé de sa priorité) ; les fins de ligne
internes d'un message deviennent « ⏎ » (un évènement par ligne).

OpenTelemetry (`otlp.rs`) : `POST /v1/traces` et `POST /v1/logs`, sur le port HTTP et sur un
port OTLP dédié (4318). Messages protobuf réduits aux champs lus (`prost`, sans génération de
code), OTLP/JSON relu dans les mêmes structures, gzip (`flate2`). Chaque span et chaque log
devient une ligne JSON dans le flux `otel-<service.name>`, lu par le décodeur JSON du moteur :
`duration`, `kind`, `status`, `traceId`, `spanId`, `parentSpanId`, attributs. Voir
[OPENTELEMETRY.md](OPENTELEMETRY.md).

## Serveur Loginu (`crates/loginu-server`)

Binaire axum sans fenêtre : sert le build de l'interface (`dist/`), l'API `POST /api/{commande}`
(les commandes de l'application de bureau, via `Engine::dispatch` de `loginu-core`), les mises à
jour en Server-Sent Events (`GET /api/updates`), un navigateur de fichiers (`/api/list_dir`),
l'export téléchargé (`/api/export`) et la réception de `loginu-ingest`. Les chemins des
arguments sont vérifiés (dossiers `--root`), un jeton protège tout sauf `/api/info`, et une
vue que plus aucun navigateur ne maintient (`/api/keepalive`) est fermée après 3 minutes.
HTTPS natif avec rustls. Côté interface, `src/lib/backend/http.ts` implémente le contrat
`Backend` (choisi quand `/api/info` répond) ; `commands.ts` partage la liste des commandes avec
`tauri.ts`.

## Couche Tauri (`src-tauri`)

`lib.rs` expose les commandes (implémentées par `Engine`, `crates/loginu-core/src/engine.rs`) (`open_view`, `set_query`, `get_rows`, `get_entry`,
`position_at`, `error_marks`, `next_error`, `distinct_values`, `histogram`, `set_grouping`, `get_group_rows`, `export_view`, `selection_text`, `read_workspace`, `set_correlation`, `related`…) et lance un thread de surveillance qui appelle `View::poll()` pour chaque vue
active et émet l'évènement `view-updated`.

`fetch.rs` fournit au moteur le transport HTTP des logs ouverts par URL (`loginu_core::remote`) :
reqwest, proxy et certificats du système, plages `Range`.

`datanuki.rs` lit les connexions de Datanuki (`datanuki_connections`) : le fichier
`connections.json` de son dossier de configuration (`io.github.mrbiggleux.datanuki`), en lecture
seule, et les mots de passe dans le trousseau du système (crate `keyring`, mêmes options que
Datanuki). `sql_execute` complète une requête qui désigne une connexion de Datanuki (champ
`datanuki`) : chaîne de connexion ADO.NET et mot de passe ne passent jamais par l'interface.

`assist.rs` et `ai.rs` portent les aides IA (désactivées par défaut, voir [AI.md](AI.md)) :
fournisseurs (Claude, OpenAI, Gemini, modèle local compatible OpenAI, point d'accès compatible
OpenAI avec clé ; GitHub Copilot par sa CLI, `copilot.rs`), réponses en flux (évènement
`loginu://ai`), clés au trousseau (`keystore.rs`), règle du poste `LOGINU_AI`. Couche reprise
de Gitsune et Makeneko ; le fournisseur compatible vient de Kodama.

`profiler.rs` lance le compagnon `loginu-dotnet`, livré dans les ressources (`dotnet/`, lancé par
`dotnet loginu-dotnet.dll` ; un chemin réglé ou le PATH le remplace) :

- profileur (`profiler_processes`, `profiler_start`, `profiler_stop`, `profiler_sessions`) : il
  liste les processus .NET, s'attache à l'un d'eux et envoie ses piles à la réception HTTP ;
- applications lancées (`dotnet_launch`, `dotnet_launch_stop`, `dotnet_launches`) :
  `loginu-dotnet run --attached` démarre l'application avec le startup hook ; fermer son entrée
  standard l'arrête, avec l'application (sous Windows comme ailleurs) ;
- commandes ponctuelles (`dotnet_env`, `dotnet_ef6`) : leur sortie est renvoyée à l'interface.

Loginu arrête les compagnons (entrée fermée ou SIGTERM, puis arrêt forcé) à la demande ou à la
fermeture. `npm run dotnet:bundle` publie le compagnon dans `src-tauri/resources/dotnet/`
(fait par `app:build` et par la construction des installateurs).

## Compagnons .NET (`dotnet/`)

`Loginu.Profiler` (outil `loginu-dotnet`, .NET 8) : profileur CPU en direct par EventPipe
(`Microsoft.Diagnostics.NETCore.Client`), enregistré par fenêtres de 2 s dont chacune finit par
le rundown du runtime ; TraceEvent résout les piles du `SampleProfiler` en noms de méthodes,
cumulées par 100 ms, thread et pile (`frames`) avant l'envoi. Voir [dotnet/README.md](../dotnet/README.md).

`Loginu.EntityFrameworkCore` (net8.0) et `Loginu.EntityFramework6` (net462, netstandard2.1) :
intercepteurs de commandes, sur un cœur commun `Loginu.Sql` (net462, netstandard2.0, sans
dépendance NuGet) qui construit l'évènement (paramètres masqués, activité en cours lue par
réflexion) et l'envoie en arrière-plan (file bornée, HTTP `POST /ingest/{source}` ou fichier
JSON lignes).

`Loginu.StartupHook` (netstandard2.0) : startup hook de `loginu-dotnet run` (`DOTNET_STARTUP_HOOKS`).
Il écoute le DiagnosticListener d'EF Core (données des évènements lues par réflexion : toutes
versions, sans référence à EF Core) et installe l'intercepteur EF6 au chargement d'EF6. Le
compagnon livre ces assemblies dans `hook/`, et la version .NET Framework de l'intercepteur
dans `ef6/` (copiée par `loginu-dotnet ef6 install`, déclarée dans le `.config`).

## Interface (`src`)

| Dossier              | Rôle                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/backend/`       | Contrat `Backend` ; implémentation Tauri, et moteur de démonstration TypeScript pour le navigateur.                                                                                                                                                                                                                                                 |
| `store/`             | État global (zustand) : réglages persistés (`settings.ts`) et vues ouvertes (`views.ts`).                                                                                                                                                                                                                                                           |
| `hooks/useRows.ts`   | Chargement des lignes visibles par blocs, avec cache.                                                                                                                                                                                                                                                                                               |
| `components/`        | Barre de titre, outils, sources, filtres, table virtualisée, détail, réglages.                                                                                                                                                                                                                                                                      |
| `lib/rules.ts`       | Mise en forme conditionnelle, évaluée sur les seules lignes visibles.                                                                                                                                                                                                                                                                               |
| `store/tabGroups.ts` | Groupes d'onglets (façon Chromium) : fonctions pures de déplacement et de regroupement, testées seules.                                                                                                                                                                                                                                             |
| `store/workspace.ts` | Espaces de travail : session rouverte au démarrage, fichiers `.loginu.json` (format et chemins relatifs dans `lib/workspaceFile.ts`) ; éléments récents dans `store/recent.ts`.                                                                                                                                                                     |
| `store/layout.ts`    | Disposition des panneaux (persistée) : tailles des zones, ancrage, part du Détail. Modèle d'ancrage repris de Makeneko dans `lib/docking.ts` (fonctions pures, testées) : zones gauche, droite, sous la grille (`bottom`) et bas de la fenêtre (`footer`), chacune en groupes d'onglets superposés ou côte à côte, panneaux fermés, zones repliées. |
| `help/`              | Aide intégrée : sujets et blocs typés (`types.ts`), contenu par langue (`fr.ts`, `en.ts`), recherche et mise en forme (`index.ts`) ; affichée par `components/help/HelpDialog.tsx`.                                                                                                                                                                 |
| `components/dock/`   | Docking : menu Panneaux de la barre de titre (`PanelsMenu.tsx`), zones et guides de dépôt façon Visual Studio (`Dock.tsx`), glisser-déposer des onglets (`store/drag.ts`), registre `panels.tsx`.                                                                                                                                                   |
| `components/panels/` | Contenu des panneaux : Sources (groupées par format), Détail de l'évènement, Statistiques, Trace (cascade d'une requête : `View::trace` côté moteur, arbre et chemin critique dans `lib/trace.ts`), Profil, Signets, Analyses IA.                                                                                                                   |

### Thèmes et coloration syntaxique

Les couleurs ne sont que des variables CSS. `styles/themes.css` définit chaque palette
(`[data-palette='darcula']` : surfaces, texte, accent, niveaux, `--syn-*`) et chaque famille
(`[data-kind='dark']` : couleurs des sources et des groupes d'onglets, contrôles natifs) ;
`hooks/useTheme.ts` pose les deux attributs sur `<html>`, et les cartes des réglages les posent
sur leur aperçu. Ajouter un thème : un bloc dans `themes.css`, une ligne dans `lib/themes.ts`.

Accent : la sarcelle du fond de l'icône pour les thèmes Loginu (`#22b3c9` en sombre, plus
foncée en clair pour rester lisible sur blanc). `--on-accent` est la couleur du texte posé
sur l'accent (boutons, pastilles) : fixée par la palette, calculée pour un accent choisi
(`lib/color.ts`, contraste WCAG). Thèmes à contraste élevé (`highContrast` dans
`lib/themes.ts`) : choisis aussi quand le système le demande (`prefers-contrast: more`,
`forced-colors`), sauf réglage contraire ; ils gardent leur accent et marquent le focus.

`lib/syntax.ts` colore le texte du panneau Détail (JSON, piles d'appels, exceptions, valeurs) en
une passe linéaire par ligne, bornée à 100 000 caractères ; `components/SyntaxText.tsx` y
superpose les résultats de recherche.

### Aides IA

`store/ai.ts` prépare ce qui part au modèle : lignes d'évènements (`lib/aiContext.ts`) passées
par `lib/redact.ts` (secrets masqués), puis suit le flux (`store/assist.ts`, `streamAi`).
Explication dans le panneau Détail (`components/ai/EventExplanation.tsx`), recherche en
langage naturel et analyses depuis le bouton ✨ de la barre d'outils (`AiMenu.tsx`), panneau
des analyses (`components/panels/AnalysisPanel.tsx`), dont l'historique est gardé d'une
session à l'autre (`useAnalyses`, liste bornée par `lib/analyses.ts`). Les filtres proposés sont vérifiés par `lib/aiFilters.ts`
avant d'être appliqués. Désactivées, aucun de ces composants n'affiche rien.

### Assistant « Application .NET »

`components/dotnet/DotnetDialog.tsx` (état : `store/dotnet.ts`) appelle les commandes `dotnet_*`
du contrat `Backend` ; `store/streams.ts` active la réception HTTP au besoin
(`ensureHttpIngest`) et ouvre les flux à leur premier évènement (`openStreamWhenReady`).

### Colonnes spéciales des vues multi-sources

`@source` (nom unique du fichier) et `@parser` (nom du format choisi pour le fichier) sont des
colonnes calculées par `view.rs`. Elles se filtrent comme les autres : le panneau Sources
s'en sert pour masquer une source ou tout un format (« filtre par parser »).

### Ajouter un panneau

1. Ajouter son identifiant à `PANEL_IDS` (`lib/docking.ts`) et sa place d'origine dans
   `DEFAULT_DOCKING` (une disposition enregistrée le reçoit à cette place : `normalizeDocking`).
2. L'enregistrer dans `components/dock/panels.tsx` (titre, icône, composant recevant l'onglet
   actif et sa zone d'ancrage). Le panneau peut être superposé à d'autres ou étroit : adapter
   sa disposition à la place disponible (voir `useDetailLayout` dans `DetailPanel.tsx`).

## Évolutions prévues

Le modèle « vue = plusieurs sources » est prévu pour accueillir d'autres sources que des
fichiers : flux reçus par le réseau (HTTP, UDP, syslog, OpenTelemetry), requêtes Entity
Framework, profils CPU… Voir les issues `zone: intégrations`.
