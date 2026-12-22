# GitHub organization: issues, Projects and releases

The repository is public and maintained by its author alone ([CONTRIBUTING.md](../CONTRIBUTING.md):
outside pull requests are not merged; [SECURITY.md](../SECURITY.md): private vulnerability
reports). Actions logs are public: never print a secret, a host name or log data in a workflow.

## Life cycle of a change

1. **Issue**: one need = one issue, created from a template (bug, feature, new log format).
   Labels `type:`, `area:`, `priority:`; a new issue carries `triage`.
2. **Project**: the issue lands in the Loginu board (see below) and moves through the columns
   _Backlog → Ready → In progress → In review → Done_.
3. **Branch + pull request**: the pull request title follows
   [Conventional Commits](https://www.conventionalcommits.org/) (checked by `pr-title.yml`: it
   sets the version), and its description contains `Closes #12`. The CI (`ci.yml`) checks the
   pull request on Windows, Linux and macOS, except drafts.
4. **Squash merge**: the pull request title becomes the commit on `main`.
5. **Automatic release**: release-please keeps a "chore(main): release x.y.z" pull request up
   to date with the CHANGELOG. Merging it creates the tag and the GitHub release; the installers
   and the server of every system (Windows, macOS Apple Silicon, Linux) and the server's Docker
   image are then built and attached (`release.yml`). Prerequisite: **Settings → Actions →
   General → Workflow permissions → "Allow GitHub Actions to create and approve pull
   requests"**, otherwise release-please cannot open its pull request. Tags look like `v0.2.0`
   (`include-component-in-tag: false`). v0.1.0 was published under the tag `loggy-v0.1.0`:
   `bootstrap-sha` (that release's commit) told release-please where to start as long as no
   `vX.Y.Z` tag existed. It has no effect any more.

| Title prefix                     | Effect on the version (before 1.0) | CHANGELOG section |
| -------------------------------- | ---------------------------------- | ----------------- |
| `feat: …`                        | 0.1.0 → 0.2.0                      | ✨ New features   |
| `fix: …`, `perf: …`              | 0.1.0 → 0.1.1                      | 🐛 / ⚡           |
| `feat!: …` or `BREAKING CHANGE:` | 0.1.0 → 0.2.0 (1.0 later)          |                   |
| `docs:`, `refactor:`, `build:`   | 0.1.0 → 0.1.1                      | 📚 / ♻️ / 📦      |
| `ci:`, `test:`, `chore:`         | no release on their own            | hidden            |

release-please offers a release as soon as a commit shows in the CHANGELOG: only the hidden
sections (`"hidden": true` in `release-please-config.json`) do not trigger one. A release pull
request opened for a mere `docs:` or `build:` can wait: it is updated on every commit to `main`.
For a pull request that must not appear in the CHANGELOG, prefer `chore:`.

Commit messages, pull request titles and descriptions, and the CHANGELOG are written in English.

## Setup (once)

### 1. Repository settings

- **Settings → General → Features**: Issues on; Wiki, Projects (of the repository),
  Discussions off.
- **Settings → General → Pull Requests**: allow **Squash merging** only, with "Default commit
  message: Pull request title". Tick "Automatically delete head branches".
- **Settings → Actions → General**:
  - "Fork pull request workflows from outside collaborators": **Require approval for all
    external contributors**;
  - Workflow permissions: **Read repository contents and packages permissions** (each workflow
    asks for what it needs) and tick **"Allow GitHub Actions to create and approve pull
    requests"** (needed by release-please).
- **Settings → Rules → Rulesets**: protect `main` (no deletion, no force push); the CI checks
  may be made required.
- **Settings → Advanced Security**: Dependabot alerts and security updates, secret scanning and
  push protection, private vulnerability reporting, CodeQL (default setup).

The only secrets are Apple's, to sign and notarize the macOS builds
([SIGNATURE.md](SIGNATURE.md)), and the updater signing key (see "Automatic updates" below);
without them the builds still work. The Bestiaire kit
(`vendor/bestiaire`, public repository) is read without a token. Every release is built by `release.yml` (public repository: Actions minutes are free).
The repository variable `PUBLICATION_LOCALE` is not set; set to `true`, it would make
`release.yml` build nothing for a new release, the installers then coming from a workstation
(`npm run publication -- --release`).

The Bestiaire site is not notified by `release.yml`: after a release, republish it from the
`bestiaire` repository (_Actions → Publication → Run workflow_). Only a local publication with
`--release` notifies it (`release-publiee` event).

#### Automatic updates (signing key)

The application updates itself from the latest published release
(`releases/latest/download/latest.json`, `src-tauri/src/updates.rs`). `release.yml` signs the
installers and attaches `latest.json` only with these **Settings → Secrets and variables →
Actions → Secrets**:

- `TAURI_SIGNING_PRIVATE_KEY`: content of the private key;
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password.

The key pair is generated once, on the author's computer (never in a workflow nor in the
repository): `npx tauri signer generate -w ~/.tauri/loginu.key`. The public key
(`~/.tauri/loginu.key.pub`) goes into `plugins.updater.pubkey` of `src-tauri/tauri.conf.json`;
keep the private key and its password in a password manager as well: a lost key means installed
copies can no longer be updated (a new key needs a manual install). Without the secret (a fork),
`release.yml` builds plain installers with a warning. The updater files (`.sig`, macOS
`.app.tar.gz`, `latest.json`) come from `src-tauri/tauri.updater.conf.json`, merged into the
configuration only when the key is there.

### 2. Labels

They are described in [`.github/labels.yml`](../.github/labels.yml) and synchronized by the
"Labels" workflow on every change on `main` (or by hand: _Actions → Labels → Run workflow_).
`aliases` rename a former label in place (issues keep it).

### 3. Project (GitHub Projects)

1. On your profile: **Projects → New project → Board**, named "Loginu".
2. Columns (_Status_ field): `Backlog`, `Ready`, `In progress`, `In review`, `Done`.
3. Add the fields:
   - **Version** (_Iteration_ or _Single select_: `0.2`, `0.3`…) to plan the versions;
   - **Priority** (_Single select_) if you prefer this field to the labels;
   - **Size** (_Single select_: S, M, L).
4. Project **Workflows** (`⋯` menu → Workflows):
   - _Auto-add to project_: filter `repo:MrBiggleux/loginu is:issue,pr is:open`;
   - _Item closed_ → Status `Done`; _Pull request merged_ → Status `Done`;
   - _Item added to project_ → Status `Backlog`.
5. Suggested views: **Board** by Status, **Table** grouped by Version, **Roadmap** on the
   Version field.

### 4. Milestones

Create one milestone per planned version (**Issues → Milestones → New milestone**: `v0.5.0`,
`v0.6.0`…) and attach the issues to it. A version's progress is then visible at a glance.

## Complete a release, or build without publishing

_Actions → Release → Run workflow_, ticking the systems wanted (Windows, macOS, Linux, Docker
image):

- with a **tag** (`v0.5.0`): the installers and the server of each ticked system are attached
  to that existing release, and the Docker image is published on GHCR;
- **without a tag**: nothing is published, the built files stay in the workflow's artifacts.
