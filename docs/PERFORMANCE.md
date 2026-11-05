# Performances

Mesures de Loginu sur de gros volumes, et comment les refaire. Les chiffres viennent d'une
machine Linux à 4 cœurs (environnement de développement en nuage), en version release ; une
machine de bureau récente fait en général mieux.

## Jeu de données

Fictif, généré par `scripts/generate-bench.mjs` (déterministe, rien n'est écrit dans le dépôt) :

```bash
node scripts/generate-bench.mjs /tmp/bench/multi 30 40000      # 30 fichiers, 1,2 M d'évènements
node scripts/generate-bench.mjs /tmp/bench/single --single 2000000   # un fichier, 2 M d'évènements
```

- **multi** : 30 fichiers de trois formats (texte générique avec piles d'appels, NLog, JSON
  lignes avec `traceId`, `spanId` et `duration`), sur la même journée : 1,2 M d'évènements,
  1,38 M de lignes, 215 Mo, fusionnés dans une seule vue.
- **single** : un fichier texte de 2 M d'évènements (2,9 M de lignes, 300 Mo).

## Banc d'essai du moteur

`crates/loginu-core/examples/bench.rs` ouvre les fichiers avec les profils de format de
l'interface et chronomètre chaque opération demandée par l'interface, avec ses paramètres
(blocs de 200 lignes, 240 intervalles de chronologie, 100 évènements liés…) :

```bash
cargo run --release -p loginu-core --example bench -- profils.json /tmp/bench/multi
```

`profils.json` : les profils intégrés (`builtin_profiles` du moteur partagé, `BUILTIN_PROFILES`) en JSON,
`[{ id, name, parser: { format, pattern, multiline, customColumns, defaultLevel } }]`.

Résultats sur **multi** (1,2 M d'évènements), avant et après les optimisations d'octobre 2026 :

| Opération                                       |                        Avant |        Après |
| ----------------------------------------------- | ---------------------------: | -----------: |
| Détection des formats (30 fichiers)             |                       570 ms |        55 ms |
| Ouverture (lecture, découpage, fusion)          |                     2 720 ms |     1 340 ms |
| Bloc de 200 lignes (grille)                     |                       0,4 ms |       0,4 ms |
| Même identifiant (panneau Détail) / trace       |                       ~30 ms |       ~30 ms |
| Chronologie (240 intervalles)                   |                        74 ms |        79 ms |
| Statistiques : niveaux / logger                 |                  96 / 118 ms |   68 / 67 ms |
| Statistiques : corrélation (60 000 valeurs)     |                       487 ms |       205 ms |
| Statistiques : identifiants presque uniques     |                       545 ms |       285 ms |
| Recherche plein texte                           |                       119 ms |       119 ms |
| Tri par colonne / sens inversé                  |                 415 / 415 ms | 350 / 0,6 ms |
| Signets : erreurs (300 premières, total)        |                        76 ms |        80 ms |
| Profil (flame graph, 400 000 spans)             |                     1 320 ms |       950 ms |
| 1 000 lignes arrivées en retard (vue fusionnée) | 58 ms + rechargement complet |         9 ms |

Sur **single** (2 M d'évènements) : ouverture en 2,8 s (≈ 105 Mo/s), 730 Mo de mémoire. Le
coût dominant est le motif du format générique : le moteur de regex qui extrait les groupes
nommés (backtracker borné) remet à zéro, pour chaque ligne, une table proportionnelle à la
taille de l'automate. Les autres moteurs essayés (PikeVM, sans Unicode) ne font pas mieux.

## Interface, de bout en bout

L'interface de production servie par `loginu-server` (même moteur), pilotée par Playwright sur
**multi** : temps entre l'action et le retour au calme (plus aucun appel au moteur en cours),
tâches longues du navigateur (> 50 ms) et durée de la plus longue image.

| Action                                         |                    Avant |        Après |
| ---------------------------------------------- | -----------------------: | -----------: |
| Ouverture des 30 fichiers                      |                    3,0 s |        2,3 s |
| Défilement, Fin, Début, page suivante          |  fluide (images ≤ 67 ms) |       fluide |
| Panneau Statistiques                           |                   845 ms |       737 ms |
| Filtre de niveau (puce ERROR)                  |                   623 ms |       405 ms |
| Tri par colonne, puis retour (2 clics)         |         1 218 + 1 600 ms | 975 + 731 ms |
| F2 × 10 (erreur suivante)                      |                   515 ms |       255 ms |
| Suivi : 6 services écrivant en même temps, 6 s | 521 ms de tâches longues |       107 ms |

## Ce qui a changé

- **Ouverture** : les fichiers d'une vue sont lus en parallèle (chacun découpe aussi ses
  lignes en parallèle) ; l'annulation est transmise aux fils de travail. La détection garde
  les motifs compilés d'un fichier à l'autre.
- **Suivi en direct d'une vue fusionnée** : un évènement plus ancien que la fin de la vue (le
  cas normal quand plusieurs services écrivent en même temps) était traité par une
  reconstruction complète (ordre, filtres, groupes, tri) et un rechargement de toute
  l'interface. Il est maintenant inséré à sa place : seules les positions suivantes sont
  décalées et seuls les nouveaux évènements sont comparés à la requête.
- **Panneaux lourds** (statistiques, chronologie, profil, erreurs des signets, puces de
  niveau) : recalculés tout de suite après une action, mais au plus toutes les 1 à 3 s pendant
  un suivi en direct (`useLiveVersion`), au lieu de deux fois par seconde.
- **Tri** : changer de sens retourne l'ordre (sans recalculer les clés) ; rien n'est retrié
  si le tri ne change pas ; clés des textes ASCII plus rapides.
- **Comptage des valeurs** (statistiques, listes de filtres) : hachage FxHash ; pour les
  colonnes à beaucoup de valeurs, tri par empreinte (un entier) plutôt que par texte.
- **Profil** : spans regroupés par trace sans table de listes ; 500 endpoints détaillés au plus
  (des noms de spans variables en créaient un par appel, tous envoyés à l'interface).
- **Signets** : la liste des erreurs ne se redessine plus à chaque changement de sélection, et
  seules les premières s'animent.

## Pistes

- Garder l'heure et la gravité de chaque évènement dans des tableaux compacts : chronologie,
  erreurs et niveaux ne liraient plus les évènements eux-mêmes (≈ 80 ms → quelques ms).
- Mémoire (≈ 2,4 fois la taille des fichiers) : chaque ligne est une `String` et chaque
  évènement porte ses colonnes ; un stockage par blocs la réduirait nettement.
