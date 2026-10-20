# Loggy — notes pour les agents

Lecteur de logs de bureau : Tauri 2 + React 19 / TypeScript (Vite) + moteur Rust.
Voir docs/ARCHITECTURE.md.

- Moteur : `crates/loggy-core` (sans Tauri). Commandes Tauri : `src-tauri/src/lib.rs`.
  Interface : `src/` (zustand, @tanstack/react-virtual). Le contrat interface ↔ moteur est
  `src/lib/backend/index.ts` ; garder `tauri.ts` et `demo.ts` alignés sur les commandes Rust.
- Vérifications : `npm run format:check && npm run lint && npm run typecheck && npm test` et
  `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace`
  (sous Linux, `src-tauri` exige `dist/` : `mkdir -p dist && touch dist/index.html`), et
  `dotnet test dotnet/Loggy.sln` pour les compagnons .NET (`dotnet/`).
- Le compagnon `loggy-dotnet` est livré dans les ressources de l'application :
  `npm run dotnet:bundle` le publie dans `src-tauri/resources/dotnet/` (non suivi par git).
- Thèmes : palettes en variables CSS (`src/styles/themes.css`, liste dans `src/lib/themes.ts`) ;
  jamais de couleur en dur dans les composants.
- Textes de l'interface, commentaires et docs en français.
- Titres de PR / commits en Conventional Commits (release-please).
- Ne jamais ajouter de logs réels au dépôt ; `samples/` contient des exemples fictifs.
