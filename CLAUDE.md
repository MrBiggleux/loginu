# Loginu — notes for agents

Desktop log viewer: Tauri 2 + React 19 / TypeScript (Vite) + Rust engine.
See docs/ARCHITECTURE.md.

- **Name**: Loginu (called **Loggy** up to 0.2). Everything visible or typed carries the name
  Loginu: crates `loginu-*`, binaries `loginu-server` and `loginu-dotnet`, .NET libraries and
  API `Loginu.*` (`AddLoginu`, `LoginuSqlOptions`), variables `LOGINU_*`, workspace extension
  `.loginu.json`, events `loginu://…`, repository `MrBiggleux/loginu`. Former names still
  accepted (do not remove): variables `LOGGY_*` (server's `lib.rs`, `LoginuSqlOptions.Env`),
  option `--loggy` of `loginu-dotnet`, `.loggy.json` files (`app: "loggy"`), EF6 interceptor
  `Loggy.*` removed by `ef6 uninstall`, `loggy-dotnet` companion on the PATH. Kept on purpose,
  since invisible and tied to the user's data: Tauri identifier `io.github.mrbiggleux.loggy`
  (data folder, WebView settings, installer upgrade) and `loggy-*` local storage keys
  (including the theme ids `loggy-dark` / `loggy-light`). History unchanged: release tag
  `loggy-v0.1.0` and the CHANGELOG's compare links; its issue, pull request and commit links up
  to 0.4.0 point at `MrBiggleux/loginu-archive` (history rewritten when the repository went
  public; the tags were kept). Icon: `public/loginu.svg`
  (variants in `docs/brand/`); `npx tauri icon public/loginu.svg` regenerates `src-tauri/icons/`
  (keep only the files already tracked).

- Engine: `crates/loginu-core` (no Tauri). Tauri commands: `src-tauri/src/lib.rs`. Parsing
  (formats, `LineDecoder`, levels, built-in profiles, filters of an event) comes from the
  Bestiaire kit, submodule `vendor/bestiaire` (`bestiaire-logparse`, and `@bestiaire/log-render`
  for syntax, levels and `<SyntaxText>` on the UI side): fix it in the `bestiaire` repository,
  then bump the submodule. After a clone: `git submodule update --init`; the `bestiaire`
  repository is public, the CI reads the submodule without a token. UI: `src/` (zustand,
  @tanstack/react-virtual). The UI ↔ engine contract is `src/lib/backend/index.ts`; keep
  `tauri.ts` and `demo.ts` aligned with the Rust commands.
- Checks: `npm run format:check && npm run lint && npm run typecheck && npm test` and
  `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace`
  (on Linux, `src-tauri` requires `dist/`: `mkdir -p dist && touch dist/index.html`), and
  `dotnet test dotnet/Loginu.sln` for the .NET companions (`dotnet/`).
- The `loginu-dotnet` companion ships in the application's resources: `npm run dotnet:bundle`
  publishes it to `src-tauri/resources/dotnet/` (not tracked by git).
- AI helpers (off by default, docs/AI.md): `src-tauri/src/ai.rs` (Loginu's instructions only),
  `assist.rs` (commands, envelopes of the `Ai` service, kit errors converted into
  `loginu-core`'s); UI `store/assist.ts`, `store/ai.ts` (analysis history kept:
  `lib/analyses.ts`, panel `AnalysisPanel`), `components/ai/`, demo `demoAi.ts`. Layer
  (providers, streaming, GitHub Copilot CLI, keys in the keyring under the `loginu` service,
  `LOGINU_AI` policy, model catalog, masking) taken from the Bestiaire kit: `bestiaire-ai` and
  `bestiaire-secrets` on the Rust side, `@bestiaire/ai` on the UI side (`lib/assist.ts`
  re-exports it); a defect is fixed in the `bestiaire` repository. Every text sent to the model
  goes through `redact` of `@bestiaire/ai` (setting `aiRedact`). An error code added to the kit
  is added to `ErrorCode` and to the translations (test `i18n.test.ts`).
- Visual Studio-style dockable panels (taken from Makeneko: fix them together): model
  `lib/docking.ts` (tested), state `store/layout.ts` (key `loggy-layout`, former versions taken
  over by `migrateLayout`), `components/dock/Dock.tsx` (zones, drop guides), drag
  `store/drag.ts` (pointer events, never HTML5 drag and drop). New panel: `PANEL_IDS` and
  `DEFAULT_DOCKING`, then `components/dock/panels.tsx`.
- Modal windows: `components/Modal.tsx` (Esc, maximize, resizable with the size kept by
  `hooks/useModalSize.ts`); Settings: `SettingsDialog` (`store/settingsDialog.ts`). Position and
  size of the main window: `tauri-plugin-window-state`.
- Lists: always `Select` (choice from a list) or `Combobox` (free text + suggestions) from
  `src/components/Select.tsx` (the same file as Gitsune and Makeneko: fix them together; logic
  tested in `lib/listbox.ts`), never native `<select>` / `<datalist>` (drawn by the system,
  outside the theme; forbidden by ESLint). A list opened in a `Popover` does not close it (click
  in `.select-popover`, Esc already handled).
- Tooltips: `data-tip` (`TooltipLayer`, follows the theme, `\n` breaks the line) when the text
  matters; `title` alone is not reliable in every WebView.
- Themes: palettes as CSS variables (`src/styles/themes.css`, list in `src/lib/themes.ts`);
  never a hard-coded color in components.
- Release notes: `CHANGELOG.md`, in English, written by release-please from the commits
  (section titles in `release-please-config.json`); text of the GitHub releases and of the
  Bestiaire site. Shown in the help and after an
  update (`store/onboarding.ts`, `components/help/ReleaseNotes.tsx`), translated in
  `src/help/changelog/fr.md` (as in Gitsune and Datanuki: same versions, sections and items in
  the same order, checked by `releaseNotes.test.ts`; `releaseNotesIn` / `TRANSLATED_RELEASES` in
  `src/help/index.ts`, parsing in `lib/releaseNotes.ts`; a version not translated yet shows in
  English with a note). A visible change needs a line in `CHANGELOG.md` (its Conventional
  Commits title, in English) and in `src/help/changelog/fr.md`: write the French line in the
  same pull request, under the coming version (a version translated in advance is allowed by
  the test), then align `fr.md` with the release PR before merging it (commit
  `chore(help): …`, a type hidden from the changelog: as `docs`, it would add itself to the
  version and make the test fail).
- Languages:
  - Documentation and instructions in English: this file, READMEs, `docs/`, issue and PR
    templates, label descriptions, workflow comments; commit messages and PR descriptions too.
    `README.md`, `CONTRIBUTING.md` and `SECURITY.md` have French copies (`*.fr.md`, with a
    language switcher at the top): change them together.
  - UI texts: French is the typed reference, the English translation is mandatory
    (`src/i18n/locales/`); built-in help in both languages (`src/help/`).
  - Code comments are in French so far: follow the language of the surrounding file. A few
    "React tip" comments (« astuce React : … ») are welcome (the author is learning React).
- PR titles / commits in Conventional Commits (release-please), in English; the PR title is
  checked by `pr-title.yml` (`pull_request`: GitHub blocks `pull_request_target` on public repositories).
- Public repository, maintained by its author alone (CONTRIBUTING.md: outside pull requests
  are not merged; SECURITY.md: private vulnerability reports). License GPL-3.0-or-later
  (versions up to 0.4.0 were MIT); `dotnet/` (libraries running inside the user's applications)
  stays MIT (`dotnet/LICENSE`, `PackageLicenseExpression`). Actions logs are public: never print
  a secret, a host name or log data in a workflow. Actions pinned by SHA (with the version in a
  comment; Dependabot updates them).
- CI (`.github/workflows/ci.yml`): pull requests (except drafts), main and manual runs; jobs
  chosen from the changed files (`changes`): UI on Linux, Rust engine and application on Linux,
  Windows and macOS, .NET on Linux and Windows; Rust caches written by main only. Still run the
  checks above locally before pushing: one push, never an empty commit.
- Tauri: npm packages and crates on the same major/minor version (`@tauri-apps/api` ↔ `tauri`,
  `@tauri-apps/plugin-x` ↔ `tauri-plugin-x`), otherwise `tauri build` refuses to build the
  installers, which the CI does not do (0.7.0 was released without them). Checked by
  `scripts/lib/tauriVersions.test.mjs`: update both sides in the same pull request.
- Release (`.github/workflows/release.yml`): release-please on `main`; a new release builds
  the installers and the server of Windows, macOS (Apple Silicon, signed and
  notarized by `scripts/macos-signing.sh` with the `APPLE_*` secrets, docs/SIGNATURE.md; ad-hoc
  signature `bundle.macOS.signingIdentity` `-` without them) and Linux (ubuntu-22.04), and the
  server's Docker image (GHCR). Manual run: systems to choose, tag to complete a release.
- Automatic updates (GitHub releases, taken from Datanuki: fix them together):
  `tauri-plugin-updater`, public key and endpoint `releases/latest/download/latest.json` in
  `tauri.conf.json` (`plugins.updater`); updater files (`.sig`, macOS `.app.tar.gz`,
  `latest.json`) produced only by `release.yml` with the `TAURI_SIGNING_PRIVATE_KEY` secret,
  through `src-tauri/tauri.updater.conf.json` (never in the main config: local builds have no
  key; the private key never leaves the secrets). Engine `src-tauri/src/updates.rs` (commands
  `update_status`, `update_check` with the changelog and its translation at the release's tag,
  `update_download`: package verified and kept in memory, `update_install`: install then
  restart; machine policy `LOGINU_UPDATES=off`, error codes `update*`); UI `lib/updates.ts`
  (tested: due checks, progress, badge, notes of the skipped versions through
  `lib/releaseNotes.ts`), `lib/updateActions.ts` (`startUpdateChecks` in `App.tsx`, automatic
  failures silent, `saveSessionNow` before installing), `store/updates.ts` (skipped version
  persisted `loginu-updates`), `components/updates/` (`UpdateBadge` in the title bar,
  `UpdateDialog` with `ReleaseCard` of the help), Settings › Updates (`UpdatesTab`), setting
  `updateCheck`; desktop only (`noUpdates` for the server); demo: `localStorage['loginu-demo-update']`
  simulates one (`demoUpdates.ts`).
- Never add real logs to the repository; `samples/` holds fictitious examples. Same for tests:
  no real host, user name, path or address (documentation ranges, `example.com`, `jane.doe`).
- Local publication (without compiling on Actions) for the Bestiaire site: `npm run
publication` (`scripts/publication.mjs`, logic tested in `scripts/lib/publication.mjs`) →
  `publication/historique.json` + `publication/<version>/notes.md` + installers; `--release`
  publishes the GitHub release and notifies the site. Optional since the repository is public
  (Actions builds every release, and does not notify the site); repository variable
  `PUBLICATION_LOCALE` (`true`, not set): release-please no longer starts the build. Script shared by the applications of the suite
  (byte-for-byte identical) (own settings: `publication` in package.json): fix it in all of them.
