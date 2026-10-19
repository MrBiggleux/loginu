# Architecture

```
loggy/
├── crates/loggy-core/   Moteur (Rust pur, sans Tauri) : testable et réutilisable
├── src-tauri/           Application de bureau : commandes et surveillance des fichiers
├── src/                 Interface React + TypeScript (Vite)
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

## Moteur (`crates/loggy-core`)

| Module       | Rôle                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parser.rs`  | Configuration d'un format (`ParserConfig`), motif regex ligne à ligne, colonnes regex personnalisées.                                                                                                          |
| `formats.rs` | Décodeurs structurés : log4j XML (évènements complets uniquement, propriétés découvertes à la volée) et W3C/IIS.                                                                                               |
| `source.rs`  | Un fichier : lecture incrémentale depuis le dernier offset, découpage en évènements (multi-lignes), ligne finale incomplète affichée provisoirement, détection de rotation/troncature.                         |
| `time.rs`    | Horodatages → millisecondes UTC (ISO, accès HTTP, syslog, dates .NET `M/d/yyyy h:mm:ss tt` et `dd/MM/yyyy`, epoch). Sans fuseau : heure locale.                                                                |
| `view.rs`    | Une vue : union des colonnes, fusion de plusieurs sources triées par heure (+ décalage par source), vue filtrée incrémentale, lignes, détail, valeurs distinctes.                                              |
| `group.rs`   | Regroupement de la vue filtrée selon une colonne : positions par groupe, mises à jour par la fin au fil des ajouts, 1 000 groupes au plus (les valeurs rares sont réunies).                                    |
| `stats.rs`   | Statistiques : histogramme de la vue filtrée (intervalles « ronds » alignés sur l'heure locale, erreurs et avertissements par intervalle).                                                                     |
| `folder.rs`  | Dossiers suivis : motifs de noms (`*.log;*.txt`, sans casse), parcours éventuellement récursif, 200 fichiers au plus (les plus récents). La vue les reparcourt toutes les 2 s et ajoute les nouveaux fichiers. |
| `error.rs`   | Erreurs structurées (code, sujet, détail), traduites par l'interface.                                                                                                                                          |
| `query.rs`   | Recherche plein texte et filtres compilés une fois (regex), dont la fenêtre de temps `@time`.                                                                                                                  |
| `detect.rs`  | Choix automatique du format d'un fichier parmi les profils fournis par l'interface.                                                                                                                            |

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

## Couche Tauri (`src-tauri`)

`lib.rs` expose les commandes (`open_view`, `set_query`, `get_rows`, `get_entry`,
`position_at`, `distinct_values`, `histogram`, `set_grouping`, `get_group_rows`…) et lance un thread de surveillance qui appelle `View::poll()` pour chaque vue
active et émet l'évènement `view-updated`.

## Interface (`src`)

| Dossier              | Rôle                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `lib/backend/`       | Contrat `Backend` ; implémentation Tauri, et moteur de démonstration TypeScript pour le navigateur.     |
| `store/`             | État global (zustand) : réglages persistés (`settings.ts`) et vues ouvertes (`views.ts`).               |
| `hooks/useRows.ts`   | Chargement des lignes visibles par blocs, avec cache.                                                   |
| `components/`        | Barre de titre, outils, sources, filtres, table virtualisée, détail, réglages.                          |
| `lib/rules.ts`       | Mise en forme conditionnelle, évaluée sur les seules lignes visibles.                                   |
| `store/tabGroups.ts` | Groupes d'onglets (façon Chromium) : fonctions pures de déplacement et de regroupement, testées seules. |
| `store/layout.ts`    | Disposition des panneaux (zones gauche/droite/bas, tailles, panneau actif), persistée.                  |
| `components/dock/`   | Docking : barre d'activité, zones d'ancrage, glisser-déposer des panneaux, registre `panels.tsx`.       |
| `components/panels/` | Contenu des panneaux : Sources (groupées par format), Détail de l'évènement, Statistiques.              |

### Colonnes spéciales des vues multi-sources

`@source` (nom unique du fichier) et `@parser` (nom du format choisi pour le fichier) sont des
colonnes calculées par `view.rs`. Elles se filtrent comme les autres : le panneau Sources
s'en sert pour masquer une source ou tout un format (« filtre par parser »).

### Ajouter un panneau

1. Ajouter son identifiant à `PanelId` et `PANEL_IDS` (`store/layout.ts`), et sa zone par
   défaut dans `defaultAreas()`.
2. L'enregistrer dans `components/dock/panels.tsx` (titre, icône, composant recevant l'onglet
   actif).

## Évolutions prévues

Le modèle « vue = plusieurs sources » est prévu pour accueillir d'autres sources que des
fichiers : serveur d'ingestion HTTP/UDP (log4net `UdpAppender` réutiliserait le décodeur
log4j XML), journal des requêtes Entity Framework / EF Core… Voir les issues `zone: intégrations`.
