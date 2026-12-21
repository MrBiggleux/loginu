## Description

<!-- What and why. The PR title follows Conventional Commits (feat:, fix:, perf:…):
     it becomes the commit and feeds the CHANGELOG. -->

Closes #

## Checks

- [ ] `npm run format:check && npm run lint && npm run typecheck && npm test`
- [ ] `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace`
- [ ] Tested in the application (`npm run app`) if the UI or the engine changes
- [ ] Visible change: a line in `CHANGELOG.md` (the English title above, written by
      release-please) and in `src/help/changelog/fr.md`, and the help topic (fr, en)

## Screenshots

<!-- For a visual change. -->
