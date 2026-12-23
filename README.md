<p align="center">
  <img src="public/loginu.svg" width="88" alt="Loginu" />
</p>

<h1 align="center">Loginu</h1>

<p align="center">
  Fast, cross-platform log viewer (Windows, macOS, Linux), with live tailing,<br/>
  multi-source views, column filters, regex columns and conditional formatting.
</p>

<p align="center"><sub>
  <em>Log</em> + <em>inu</em> (犬, dog): a detective shiba that follows the trail in your logs.
  Formerly <strong>Loggy</strong>.
</sub></p>

<p align="center">
  <a href="https://github.com/MrBiggleux/loginu/actions/workflows/ci.yml"><img src="https://github.com/MrBiggleux/loginu/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/MrBiggleux/loginu/releases"><img src="https://img.shields.io/github/v/release/MrBiggleux/loginu?include_prereleases&label=version" alt="Version" /></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.fr.md">Français</a>
</p>

---

## Features

- **Fast**: Rust engine, incremental reading and parallel processing; the interface only
  renders visible rows. Order of magnitude: ~150 MB/s when loading, search across 3 million
  lines in ~0.2 s (measurements and benchmark: [docs/PERFORMANCE.md](docs/PERFORMANCE.md)).
- **Auto-refresh**: only appended bytes are read again; file rotation and truncation are
  detected. Optional auto-scroll, pause per view.
- **Folder following**: follow a folder (patterns `*.log;*.txt`, subfolders optional); files
  that appear in it (rotation, one file per day…) are added to the view automatically, with
  their format detected. Dropping a folder onto the window follows it.
- **Logs by URL** (desktop app): “Open a URL” (Ctrl+L, globe in the title bar) downloads a log
  served over HTTP(S), detects its format and follows it like a file: fetched again every 5 s,
  only the end is requested when the server accepts `Range` requests; a replaced document is
  read again in full. A server that ignores `Range` sends back the whole document: it is then
  fetched less often (depending on its size, and less and less often, up to 1 min, as long as
  it does not change). Servers that require signing in (Bamboo, Jenkins, GitLab…): personal
  token or username and password, kept in the system keychain for that host, never in the
  address.
- **Multi-source views**: open several files together (including different formats); they are
  merged and sorted by time. A right-click or the Details panel filters **±5 s / ±30 s /
  ±2 min around an event** across all sources. A per-source time offset corrects mismatched
  clocks or time zones.
- **Automatically detected formats**:
  - text split by regex: log4j/logback, log4net, ASP.NET Core console (indented message, `=>`
    scopes, `info`/`fail`… levels), SQL Server ERRORLOG (error number and severity as
    columns), Spring Boot, Python `logging`, Serilog, NLog, HTTP access, Nginx and Apache
    errors, PostgreSQL (DETAIL, HINT, STATEMENT attached), MySQL 8, CBS / DISM (Windows), BSD
    syslog…;
  - files in UTF-8, UTF-16 (detected by its BOM, like the SQL Server ERRORLOG) or
    Windows-1252 (older Windows applications: each line that is not valid UTF-8 is read as
    Windows-1252);
  - **log4j / log4net XML** (`<log4j:event>`), including properties (`log4net:HostName`, `correlationId`…);
  - **JSON, one event per line** (or per indented object spanning several lines, starting with
    a line holding only `{`): Serilog CLEF (`@t`, `@mt`…), Serilog.Sinks.Http, pino and bunyan
    (numeric levels), GELF (Graylog), **Docker json-file** (the application's line, often
    itself JSON or logfmt, is decoded; lines split beyond 16 KB are joined back), **journald**
    (`journalctl -o json`, `-o json-pretty` or `-o json-seq`: priority, program, systemd unit;
    add `--all` to keep fields larger than 4 KB); other keys become properties;
  - **journalctl -o short-iso** (and `short-iso-precise`), and rsyslog files with ISO dates:
    `date host program[pid]: message`, including continuation lines and `-- Boot … --`
    markers; the level is read from the start of the message when present (`fail: …`,
    `[WARN] …`);
  - **systemd journal export** (`journalctl -o export`, the `systemd-journal-remote` format):
    same columns as journald JSON, including binary fields (multi-line message, ANSI colors
    stripped);
  - **Kubernetes CRI** (containerd, CRI-O: `timestamp stdout F …`, partial lines joined back,
    JSON or logfmt content decoded) and **logfmt** (`time=… level=info msg="…"`);
  - **W3C extended**: IIS (level derived from the HTTP status), HTTPERR (rejection reason) and
    Windows Firewall (`pfirewall.log`: local times, blocked connections as warnings);
  - **Syslog RFC 5424** (`<165>1 2026-10-19T09:41:02Z host app …`): level and facility derived
    from the priority, structured data `[id param="value"]` as `id:param` columns (a `traceId`
    there is recognized by correlation);
  - **.NET Exception Management** (`------- Exception Log Entry -------` blocks);
  - **CPU profiles**: speedscope (`dotnet-trace convert --format speedscope`, py-spy, rbspy),
    Chrome trace (`traceEvents`) and V8 profile (`.cpuprofile`, `node --cpu-prof`). Stacks are
    aggregated per 100 ms window and per thread, and are shown in the Profile panel (flame
    graph, call tree); a timestamped profile is placed on the timeline.
  - **browser network traces (HAR)**: the export of the DevTools Network tab (Chrome, Edge,
    Firefox, Safari), Fiddler or Playwright; one request per row, with its duration, its status
    (4xx as warnings, 5xx and blocked requests as errors), its headers, its timings and its text
    bodies. A `traceparent` or an `X-Correlation-Id` links it to the server logs.
- **Tabs and dockable panels**: a **+** button opens an empty tab to fill (double-click to
  rename it, right-click for its menu). Tabs are reordered by drag and drop and arranged into
  named, colored, collapsible **tab groups**, as in Chrome or Edge. Panels (Sources, Details,
  Statistics, Trace) dock on the left, on the right, below the grid or at the bottom of the
  window (full width, as in Visual Studio) by drag and drop: as a tab of another panel, or
  stacked in the same area (for example Details and Statistics one above the other on the
  right). They resize without a fixed limit (the grid keeps enough room to stay readable) and
  collapse; the layout is remembered. **Focus mode** (⇧⌘F / Ctrl+Shift+F, or the toolbar
  button) shows the event list alone across the whole window; Esc or the same button restores
  the layout.
- **Sources panel**: files of the view grouped by format, add/remove, format and time offset
  per file, hiding a source or **a whole format (filter by parser)**.
- **Statistics panel**: key figures of the filtered view (events, errors, warnings, period),
  event **timeline** (a click or a drag filters the period), breakdown by level, by source and
  most frequent values of a column.
- **Multi-line events**: stack traces and long messages attached to their event.
- **Timeline above the grid**: histogram of events (errors and warnings highlighted); a drag
  filters the period and the timeline zooms in on it. Can be hidden from the toolbar.
- **Grouping entries** by a column (level, source, logger…): collapsible groups with their
  event count, sorted by count, value or first occurrence; they follow filters and new lines.
- **Multiple selection and export**: Shift + click selects a range, ⌘ / Ctrl + click adds or
  removes a row (Shift + arrows, ⌘A / Ctrl+A); ⌘C / Ctrl+C copies the full text of the events.
  The filtered view, or the selected rows, can be exported as plain text or CSV (displayed
  columns, readable by Excel).
- **Correlation identifiers**: right-clicking a value → “Follow this identifier” filters the
  events of all sources that contain it (properties included). Equivalent columns
  (`correlationId`, `X-Correlation-Id`, `traceId`…, configurable) are merged into a
  “Correlation” column, and an event's details list the other events with the same identifier
  along with their time offset.
- **Receiving logs over the network** (settings → Network): HTTP `POST /ingest` (JSON, JSON
  lines, arrays) and `/api/events/raw`, compatible with the Serilog Seq sink (port 5341 by
  default); UDP as log4j XML (log4net `UdpAppender`, NLog); **syslog** over UDP and TCP on the
  same port (514 by default; RFC 5424 and RFC 3164: rsyslog, syslog-ng, network devices, Linux
  servers). Each sender becomes a stream, opened in a view like a file and mergeable with local
  files; memory is bounded per stream.
- **OpenTelemetry traces and logs** (OTLP/HTTP, port 4318, protobuf or JSON): a .NET
  application with `AddOtlpExporter` sends its requests, HTTP calls, SQL queries and logs to
  Loginu, one stream per service. Each span becomes an event with its duration (bar and
  readable unit, “> 500 ms” filter), its status and its `traceId`, linked to the logs through
  correlation; built-in “Slow spans” and “HTTP errors” rules. The **Trace** panel shows a
  request's waterfall: nested spans on a timeline, logs at their point in time, critical path,
  zoom. The **Profile** panel aggregates the spans of the view's period and filters: flame
  graph (zoom, search, colors by type or by service), call tree (total time, self time, p95)
  and per-endpoint statistics (mean, p50, p95, errors, slowest requests). See
  [docs/OPENTELEMETRY.md](docs/OPENTELEMETRY.md).
- **Live .NET profiler**: the `loginu-dotnet` companion ([dotnet/](dotnet/README.md)) attaches
  to a .NET application without restarting it (EventPipe, no administrator rights) and sends
  its call stacks to Loginu; the Profile panel shows their flame graph, next to the logs and
  traces of the same period. Started from Loginu (**Profile .NET**) or from the command line
  towards a `loginu-server`.
- **Entity Framework SQL queries, without changing the application**: the **.NET
  application** wizard launches a .NET 6+ application (project, DLL or executable) with the
  startup hook shipped with Loginu — its EF Core and EF6 queries, its console output and, if
  needed, its CPU profile arrive in streams —, gives the environment variables to set for
  Visual Studio, IIS or a service, and installs the EF6 interceptor of a .NET Framework
  application (two dependency-free DLLs, declared in its `web.config`, with a backup). Loginu
  runs the commands of the `loginu-dotnet` companion itself, shipped with the application. In
  code, the `Loginu.EntityFrameworkCore` and `Loginu.EntityFramework6` libraries
  ([dotnet/](dotnet/README.md)) do the same. Each query carries its SQL, its parameters
  (maskable), its duration, its rows, its error and its `traceId`; slow queries are
  highlighted, SQL is formatted and highlighted in the Details panel.
- **SQL queries from logs**: a query is recognized in SQL events and in ordinary messages
  (`Executing command: SELECT …`, EF Core parameters followed by the query, Hibernate); the
  Details panel formats it, copies it with or without its parameter values, and **runs** it on
  SQL Server, PostgreSQL or Oracle (connections in Settings → Databases, `loginu-dotnet sql`,
  managed drivers): parameters prefilled, transaction rolled back by default, results ready to
  copy into a spreadsheet.
- **Optional AI assistance** (off by default, Settings → AI): **explain** an event (Details
  panel), **search in natural language** (“PaymentService errors since 9 am, except timeouts”
  → checked filters, to apply), **analyze** a selection or the view's errors (summary,
  timeline, likely cause, leads, then questions). With Claude, ChatGPT, Gemini (API key in the
  keychain), GitHub Copilot (its CLI) or a local model (LM Studio, Ollama); secrets are masked
  before sending. See [docs/AI.md](docs/AI.md).
- **Workspaces**: tabs (sources, formats, offsets, filters, grouping, tab groups) are reopened
  at startup, and can be saved to a `.loginu.json` file (⌘S / Ctrl+S) with relative paths, to
  share with your team. Once a workspace has been saved, the home screen shows at startup: on
  one side, opening files or a folder; on the other, workspaces and the last session,
  favorites, then recent files (those that no longer exist are flagged). A star makes a file,
  a folder or a workspace a favorite: it is never removed from the home screen. A long opening
  shows its progress and can be canceled (**Cancel** button or Esc): tabs already reopened
  stay, and monitoring of open views continues.
- **Filters** per column (contains, equals, regex, list of values, comparisons…), full-text or
  regex search with highlighting, level chips with counters. Levels of all formats are
  normalized (TRACE, DEBUG, INFO, WARN, ERROR, FATAL): `INF`, `Information`, `info` or `fail`
  are filtered and counted together; the text keeps the original name.
- **Context menus** on cells (filter, exclude, time window, follow an identifier, copy, group)
  and on column headers (filter, group, fit width to content — also by double-clicking the
  edge —, hide or show a column).
- **Regex columns**: extract a value (user, duration, identifier…) from the whole event or
  from another column, then filter on it.
- **Conditional formatting**: color, background, side bar, bold, italic, strikethrough,
  dimmed; on the row or the cell, based on a condition on a column.
- **Complete themes**: Loginu, Darcula and IntelliJ (JetBrains), One Dark, Nord, Solarized and
  GitHub, in light and dark (surfaces, text, levels, syntax highlighting); system, light or
  dark mode, with a theme of your choice from each family; accent color (by default the
  icon's teal), density, font, size.
- **High contrast** (accessibility): a light theme and a dark theme with WCAG AAA contrast
  (text, levels, syntax highlighting), strong borders and keyboard focus; also chosen
  automatically when Windows or macOS asks for more contrast (setting can be turned off).
- **Syntax highlighting** in the Details panel: JSON, .NET, Java, JavaScript and Python stack
  traces (library frames dimmed, application methods highlighted), exceptions, levels, dates,
  GUIDs, numbers, paths and URLs — a single linear, bounded pass, with no effect on the grid.
- **Platform-aware keyboard shortcuts**: ⌘ on macOS (⌘O, ⌘T, ⌘F, ⌘,), Ctrl on Windows and
  Linux.
- **Multilingual**: French and English (system language by default, selectable in the
  settings); adding a language comes down to a single translation file.
- **Built-in help** (F1, or “?” in the title bar): getting started, shortcuts, and a guide per
  technology to send your logs to Loginu (Serilog, ILogger, OpenTelemetry, NLog, log4net,
  Java, Node.js, Python, syslog, journald, Docker, Kubernetes, IIS, SQL Server), with snippets
  to copy that use the configured ports.

## Installation

Download the installer for your system from the
[releases](https://github.com/MrBiggleux/loginu/releases) (`.msi`/`.exe`, `.dmg`, `.deb`/`.rpm`/`.AppImage`).

> On macOS (Apple Silicon), the application is signed and notarized by Apple after version
> 0.5.0; up to 0.5.0, allow its first launch in **System Settings › Privacy & Security › Open
> Anyway**. The Windows installers are not signed yet: SmartScreen will show a warning the first
> time they are opened.

**Updates**: from 0.6.0, the desktop application looks for a new release at startup and then
every six hours (**Settings › Updates**; `LOGINU_UPDATES=off` turns it off for a whole
computer), shows its notes in the interface's language, downloads it, checks its signature and
installs it on restart — Windows (NSIS or MSI), macOS, Linux AppImage, `.deb` and `.rpm` (the
last two ask for the administrator password). Versions up to 0.5.0 have no updater: install
0.6.0 once by hand. The Loginu server is updated through its Docker image or archive.

## Loginu server (web interface)

`loginu-server` publishes Loginu on a server (VM, container): the team uses it from a browser,
without installing the application. It reads files from the allowed folders, receives the logs
sent by applications (same endpoints as the desktop app) and pushes new lines live.

```bash
# HTTP on a chosen port, files from /var/log, access protected by a token
loginu-server --listen 0.0.0.0:8080 --root /var/log --token "$LOGINU_TOKEN"

# HTTPS (PEM certificate and key), plus UDP log4j XML and syslog (UDP and TCP) reception
loginu-server --listen 0.0.0.0:8443 --tls-cert cert.pem --tls-key key.pem \
  --root /var/log --token "$LOGINU_TOKEN" --udp 0.0.0.0:7071 --syslog 0.0.0.0:514

# Docker: logs to read are mounted in /logs; syslog received on 5514, published on 514
docker run -p 8080:8080 -p 514:5514/udp -p 514:5514/tcp -v /var/log:/logs:ro \
  -e LOGINU_TOKEN=… ghcr.io/mrbiggleux/loginu-server

# On Linux servers (rsyslog, /etc/rsyslog.d/loginu.conf): @@ for TCP, @ for UDP
*.* @@loginu-host:514
```

- **Listening**: `--listen address:port` (`127.0.0.1:8080` by default); HTTPS with
  `--tls-cert` and `--tls-key`, HTTP otherwise.
- **Access**: only the `--root` folders can be read (the server's file browser replaces the
  dialogs); with `--token`, the interface (`https://server/?token=…`), the API and HTTP
  reception require the token (`Authorization: Bearer`, or `X-Seq-ApiKey` for Serilog). UDP and
  syslog have no authentication (the protocol does not provide any): keep them to a trusted
  network or protect them with the firewall.
- **OpenTelemetry**: `POST /v1/traces` and `POST /v1/logs` on the main port, with the token
  (`OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>`).
- **Syslog**: `--syslog address:port` listens over UDP and TCP (RFC 6587 framing: octet
  counting or end of line). A port below 1024 (514) requires administrator rights outside a
  container.
- Each option has its environment variable (`LOGINU_LISTEN`, `LOGINU_ROOTS`, `LOGINU_TOKEN`…):
  `loginu-server --help`. Per-system archives (executable + interface) are attached to the
  releases.
- **Coming from Loggy (≤ 0.2)**: everything is now named Loginu (`loginu-server`,
  `loginu-dotnet`, `LOGINU_*`, `.loginu.json`, `Loginu.*` in .NET). The old names are still
  understood: `LOGGY_*` variables (the server reports those to rename), the `--loggy` option,
  `.loggy.json` workspaces, the EF6 interceptor installed by Loggy (replaced by
  `loginu-dotnet ef6 install`, removed by `uninstall`). Application settings and data are
  kept.

## Development

Prerequisites: [Node.js 22+](https://nodejs.org), [Rust](https://rustup.rs) (via rustup), and
the [Tauri system dependencies](https://tauri.app/start/prerequisites/): on Windows, the “Build
Tools for Visual Studio” (“Desktop development with C++” workload) and WebView2; Xcode CLT on
macOS; `libwebkit2gtk-4.1-dev` on Linux.

The Rust version is pinned by [`rust-toolchain.toml`](rust-toolchain.toml): rustup installs it
on its own at first launch. `npm run app` first checks the prerequisites (`npm run doctor`) and
tells you what to do if one is missing. For example, with a rustup installed by winget without
a toolchain: `rustup default stable`.

The log parsing engine and log rendering come from the Bestiaire kit, as a submodule
(`vendor/bestiaire`, public repository [`MrBiggleux/bestiaire`](https://github.com/MrBiggleux/bestiaire)): clone with
`git clone --recurse-submodules`, or after a clone `git submodule update --init`.

```bash
npm install
npm run app          # desktop app, hot reload
npm run dev          # interface only in the browser, with a demo engine
npm run gen:log -- samples/live.log 5   # writes 5 lines/s to test tailing
npm run app:build    # installer for the current system
```

Checks (run them before pushing; the CI runs them again on every pull request, on Windows,
Linux and macOS):

```bash
npm run lint && npm run typecheck && npm test
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
dotnet test dotnet/Loginu.sln   # .NET companions (.NET 10 SDK)
```

Benchmark the engine on your own files, without the interface:

```bash
cargo run --release -p loginu-core --example inspect -- app.log iis.log events.xml
```

The [`samples/`](samples) folder contains an example of each format.

### Release notes

`CHANGELOG.md`, in English, is written by release-please from the commit messages and pull
request titles (Conventional Commits): it is the text of the GitHub releases and of the
Bestiaire site. The application shows the notes in the user's language, translated in
[`src/help/changelog/fr.md`](src/help/changelog/fr.md) (same versions, sections and items in
the same order, checked by `src/lib/releaseNotes.test.ts`); a version not translated yet shows
in English. A visible change therefore needs a line in `CHANGELOG.md` (its `feat:`, `fix:`…
title) and in `src/help/changelog/fr.md`.

Issue, pull request and commit links of versions up to 0.4.0 point at
`MrBiggleux/loginu-archive`, the repository that keeps the history from before Loginu went
public (the tags were kept, so the compare links did not change).

### Publishing a release yourself (Bestiaire site)

Without building on GitHub Actions: `npm run publication` builds
the installers on this machine and prepares the folder expected by the Bestiaire site
(`public/telechargements/loginu/`); `--release` also publishes them on GitHub.

```sh
npm run publication                                  # version from package.json
npm run publication -- --version 0.5.0-beta.1        # pre-release
npm run publication -- --release                     # + GitHub release, then the site is republished
npm run publication -- --sortie ../bestiaire/public/telechargements/loginu
npm run publication -- --notes-seules
```

- **Output**: `publication/<version>/notes.md` and the installers (`*-setup.exe`, `*.msi`,
  `*.dmg`, `*.AppImage`, `*.deb`, `*.rpm`), plus `publication/historique.json`, the notes of
  every published version in the site's format (completed at each publication, including the
  versions from `CHANGELOG.md`).
- **Notes**: the version's section in `CHANGELOG.md` if it exists, otherwise the commits
  (Conventional Commits) since the previous tag, arranged like the other applications'
  changelog (✨ Nouveautés, 🐛 Corrections…: headings of the script shared by the suite).
- **Version**: `--version` is written into `package.json` and `Cargo.toml` for the duration of
  the build (version seen by the interface and by the engine), then these files are restored,
  even after an error or a Ctrl+C.
- **Signatures**: with the updater private key (`TAURI_SIGNING_PRIVATE_KEY_PATH`, its path, or
  `TAURI_SIGNING_PRIVATE_KEY`, its content, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`), each
  installer gets its `.sig`, published next to it; without a key, just a warning. No
  `latest.json` is written: installed copies are not offered a release published this way, and
  while it is the latest release, automatic updates stay silent. Prefer the Release workflow for
  any version meant to reach existing installations.
- **Systems**: each machine only produces its own installers; build on each system then merge
  the folders (an existing folder is completed). A non-numeric pre-release (`-beta.1`) has no
  MSI installer: WiX rejects it, only the NSIS installer is produced.
- **`--release`** (GitHub CLI `gh` signed in, commit already pushed): a release is created with
  the installers and the notes (a pre-release if the version is one), or the installers are
  added to an existing release; the Bestiaire site is notified and republishes itself
  (`--sans-site` to skip it). Since the repository is public, every release is built on Actions
  and this publication is optional. With the `PUBLICATION_LOCALE` repository variable (not set)
  set to `true`
  (Settings → Secrets and variables → Actions → Variables), the release created by
  release-please is no longer built on Actions: `npm run publication -- --release` adds the
  installers built on the machine to it (the server is then published by a manual run); manual
  runs of the workflow remain possible.
- `--sans-compilation` reuses the installers already built; application-specific settings are
  in the `publication` section of `package.json`; `npm run publication -- -h` for full
  details. Script shared by the applications of the suite (taken from Datanuki).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): Rust engine, Tauri layer, server, React interface.
- [GitHub organization](docs/GITHUB.md): issues, Projects, versions and releases.
- [macOS signing](docs/SIGNATURE.md): certificate, notarization, secrets.
- [OpenTelemetry](docs/OPENTELEMETRY.md): traces and logs of .NET applications.
- [AI assistance](docs/AI.md): providers, what is sent, masked secrets, managed machines.
- [React tips](docs/REACT.md): the React concepts used in the code, to learn as you go.
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

[GNU GPL v3.0 or later](LICENSE) (`GPL-3.0-or-later`), © 2026 MrBiggleux. Loginu may be used,
studied, modified and redistributed; a modified version that is distributed must be distributed
under the same license, with its source code. Versions up to 0.4.0 were released under the MIT
license.

The .NET libraries and companion in [`dotnet/`](dotnet/) (`Loginu.Sql`,
`Loginu.EntityFrameworkCore`, `Loginu.EntityFramework6`, the startup hook and `loginu-dotnet`)
stay under the [MIT license](dotnet/LICENSE): they run inside your own applications, which keep
their license.
