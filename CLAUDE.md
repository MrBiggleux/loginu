# Loginu — notes pour les agents

Lecteur de logs de bureau : Tauri 2 + React 19 / TypeScript (Vite) + moteur Rust.
Voir docs/ARCHITECTURE.md.

- **Nom** : Loginu (appelé **Loggy** jusqu'à la 0.2). Tout ce que l'on voit ou que l'on tape
  porte le nom Loginu : crates `loginu-*`, binaires `loginu-server` et `loginu-dotnet`,
  bibliothèques et API .NET `Loginu.*` (`AddLoginu`, `LoginuSqlOptions`), variables
  `LOGINU_*`, extension `.loginu.json` des espaces de travail, évènements `loginu://…`, dépôt
  `MrBiggleux/loginu`. Anciens noms encore acceptés (ne pas retirer) : variables `LOGGY_*`
  (`lib.rs` du serveur, `LoginuSqlOptions.Env`), option `--loggy` de `loginu-dotnet`,
  fichiers `.loggy.json` (`app: "loggy"`), intercepteur EF6 `Loggy.*` retiré par
  `ef6 uninstall`, compagnon `loggy-dotnet` du PATH. Gardés exprès, car invisibles et liés aux
  données de l'utilisateur : identifiant Tauri `io.github.mrbiggleux.loggy` (dossier des
  données, réglages de la WebView, mise à jour de l'installateur) et clés `loggy-*` du stockage
  local (dont les identifiants de thèmes `loggy-dark` / `loggy-light`). Historique inchangé :
  tags de release `loggy-v0.1.0` et liens du CHANGELOG (tenu par release-please). Icône :
  `public/loginu.svg` (variantes dans `docs/brand/`) ; `npx tauri icon public/loginu.svg`
  régénère `src-tauri/icons/` (ne garder que les fichiers déjà suivis).

- Moteur : `crates/loginu-core` (sans Tauri). Commandes Tauri : `src-tauri/src/lib.rs`.
  L'analyse (formats, `LineDecoder`, niveaux, profils intégrés, filtres d'un évènement) vient
  du kit du Bestiaire, sous-module `vendor/bestiaire` (`bestiaire-logparse`, et
  `@bestiaire/log-render` pour la syntaxe, les niveaux et `<SyntaxText>` côté interface) :
  corriger dans le dépôt `bestiaire`, puis monter le sous-module. Après un clone :
  `git submodule update --init` ; CI avec le secret `BESTIAIRE_TOKEN` (docs/GITHUB.md).
  Interface : `src/` (zustand, @tanstack/react-virtual). Le contrat interface ↔ moteur est
  `src/lib/backend/index.ts` ; garder `tauri.ts` et `demo.ts` alignés sur les commandes Rust.
- Vérifications : `npm run format:check && npm run lint && npm run typecheck && npm test` et
  `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace`
  (sous Linux, `src-tauri` exige `dist/` : `mkdir -p dist && touch dist/index.html`), et
  `dotnet test dotnet/Loginu.sln` pour les compagnons .NET (`dotnet/`).
- Le compagnon `loginu-dotnet` est livré dans les ressources de l'application :
  `npm run dotnet:bundle` le publie dans `src-tauri/resources/dotnet/` (non suivi par git).
- Aides IA (désactivées par défaut, docs/AI.md) : `src-tauri/src/ai.rs` (consignes de Loginu
  seulement), `assist.rs` (commandes, enveloppes du service `Ai`, erreurs du kit converties en
  celles de `loginu-core`) ; interface `store/assist.ts`, `store/ai.ts` (historique des
  analyses gardé : `lib/analyses.ts`, panneau `AnalysisPanel`), `components/ai/`, démo
  `demoAi.ts`. Couche (fournisseurs, flux, GitHub Copilot CLI, clés au trousseau sous le
  service `loginu`, règle `LOGINU_AI`, catalogue des modèles, masquage) reprise du kit du
  Bestiaire : `bestiaire-ai` et `bestiaire-secrets` côté Rust, `@bestiaire/ai` côté interface
  (`lib/assist.ts` le réexporte) ; un défaut se corrige dans le dépôt `bestiaire`. Tout texte
  envoyé au modèle passe par `redact` de `@bestiaire/ai` (réglage `aiRedact`). Un code
  d'erreur ajouté au kit s'ajoute à `ErrorCode` et aux traductions (test `i18n.test.ts`).
- Panneaux ancrables façon Visual Studio (repris de Makeneko : corriger ensemble) : modèle
  `lib/docking.ts` (testé), état `store/layout.ts` (clé `loggy-layout`, anciennes versions
  reprises par `migrateLayout`), `components/dock/Dock.tsx` (zones, guides de dépôt),
  glisser `store/drag.ts` (évènements pointeur, jamais le glisser-déposer HTML5). Nouveau
  panneau : `PANEL_IDS` et `DEFAULT_DOCKING`, puis `components/dock/panels.tsx`.
- Fenêtres modales : `components/Modal.tsx` (Échap, agrandir, redimensionnable avec la taille
  gardée par `hooks/useModalSize.ts`) ; Réglages : `SettingsDialog` (`store/settingsDialog.ts`).
  Position et taille de la fenêtre principale : `tauri-plugin-window-state`.
- Listes : toujours `Select` (choix dans une liste) ou `Combobox` (texte libre + suggestions)
  de `src/components/Select.tsx` (le même fichier que Gitsune et Makeneko : corriger ensemble ;
  logique testée dans `lib/listbox.ts`), jamais de `<select>` / `<datalist>` natifs (dessinés
  par le système, hors thème ; interdits par ESLint). Une liste ouverte dans un `Popover` ne le
  ferme pas (clic dans `.select-popover`, Échap déjà traité).
- Infobulles : `data-tip` (`TooltipLayer`, suit le thème, `\n` passe à la ligne) quand le texte
  compte ; `title` seul n'est pas fiable dans toutes les WebView.
- Thèmes : palettes en variables CSS (`src/styles/themes.css`, liste dans `src/lib/themes.ts`) ;
  jamais de couleur en dur dans les composants.
- Textes de l'interface, commentaires et docs en français.
- Titres de PR / commits en Conventional Commits (release-please).
- Minutes GitHub Actions comptées (dépôt privé ; Windows ×2, macOS ×10) : ni les commits ni
  les PR ne lancent la CI (seul le workflow Release tourne sur `main`, pour release-please et
  les installateurs). Tout se vérifie en local avant de pousser ; la CI reste disponible à la
  main (_Actions → CI → Run workflow_). Le titre des PR n'est plus vérifié automatiquement :
  le soigner (Conventional Commits) ; regrouper les commits avant de pousser.
- Ne jamais ajouter de logs réels au dépôt ; `samples/` contient des exemples fictifs.
- Publication locale (sans compilation sur Actions) pour le site du Bestiaire : `npm run
publication` (`scripts/publication.mjs`, logique testée dans `scripts/lib/publication.mjs`) →
  `publication/historique.json` + `publication/<version>/notes.md` + installateurs ; `--release`
  publie la release GitHub et prévient le site. Variable `PUBLICATION_LOCALE` : release-please ne
  lance plus la compilation. Script commun aux applications de la suite (identique octet pour octet) (réglages propres :
  `publication` de package.json) : le corriger dans toutes.
