**English** · [Français](CONTRIBUTING.fr.md)

# Contributing to Loginu

Loginu is public to be read and reused (GPL-3.0-or-later license, see [LICENSE](LICENSE); the
.NET libraries of `dotnet/` are under the MIT license), but it is maintained by its author
alone: **outside pull requests are not merged**.

- A bug, an idea or a log format to support: open an issue (templates provided). Remove
  anything sensitive from the logs you paste first (host names, addresses, users, tokens).
- A security vulnerability: see [SECURITY.md](SECURITY.md), never a public issue.
- You are free to fork the repository and adapt the code under the terms of the license.

The rest of this page describes how the project is worked on, for the author and for forks.

## Getting started

See the “Development” section of the [README](README.md). In short:
`git submodule update --init` (Bestiaire kit, `vendor/bestiaire`), `npm install` then
`npm run app`. To work on the interface alone, `npm run dev` opens it in the browser with a
demo engine (generated logs).

## Organization

- One issue per topic; the full flow (project, versions, releases) is described in
  [docs/GITHUB.md](docs/GITHUB.md).
- One branch per issue, one PR per branch, _squash_ merge.
- The **PR title** follows [Conventional Commits](https://www.conventionalcommits.org/en/):
  `feat(formats): support Serilog JSON`, `fix: sorting of sources without timestamps`…
  It becomes the commit message and feeds the CHANGELOG.

## Conventions

- **Rust**: `cargo fmt`, `cargo clippy -- -D warnings`. The engine (`crates/loginu-core`) does
  not depend on Tauri: add tests there (temporary files with `tempfile`).
- **TypeScript**: Prettier + ESLint (`npm run format`, `npm run lint`), `strict` mode.
- **Languages**: documentation, commit messages, pull requests and the CHANGELOG in English.
  UI texts: French is the typed reference, the English translation is mandatory
  (`src/i18n/locales/`). Code comments are in French so far: follow the language of the
  surrounding file.
- **Real data**: never add production logs to the repository (names, e-mails, machines…). The
  examples in `samples/` are fictitious.

## Adding a format

The parsing engine is shared with the other applications of the suite: it lives in the
`bestiaire` repository (`crates/bestiaire-logparse`, submodule `vendor/bestiaire`). A format is
fixed or added **there** (PR on `bestiaire`), then the submodule is bumped here
(`git -C vendor/bestiaire checkout <commit>` and `git add vendor/bestiaire`).

- **Text format**: a simple regex profile is often enough, in `builtin_profiles` of
  `crates/bestiaire-logparse/src/profiles.rs`, then
  `BESTIAIRE_BLESS=1 cargo test -p bestiaire-logparse` to regenerate its copy read by the
  interfaces (`packages/log-render/src/builtin.json`); can be tested in _Settings → Formats_.
- **Structured format** (JSON, XML…): a decoder in `formats.rs` of the same crate, a
  `FormatKind` variant, its detection in `detect.rs`, and a fictitious example in `fixtures/`
  (and in `samples/` here).

## Adding a language

1. Copy `src/i18n/locales/en.ts` to `src/i18n/locales/xx.ts` and translate the texts. The
   `Messages` type guarantees that no key is missing: TypeScript refuses to compile otherwise.
2. Add the language to `LANGUAGES` (`src/i18n/languages.ts`) with its locale (number and date
   formats) and its flag, imported from `country-flag-icons/react/3x2` (SVG: identical
   rendering on Windows, macOS and Linux, unlike emoji flags).
3. `npm test` checks that all keys are present and non-empty.

In code, texts go through `const t = useT()` then `t('section.key', { variable })`
(autocompleted keys). Plurals are written `{ one: '…', other: '…' }` with a `count`
parameter. Errors from the Rust engine arrive as codes (`errors.*`), translated by
`describeError`.
