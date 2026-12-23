# Architecture

```
loginu/
├── crates/loginu-core/   Engine (pure Rust, no Tauri): testable and reusable
├── src-tauri/           Desktop application: commands and file watching
├── src/                 React + TypeScript interface (Vite)
├── dotnet/              .NET companions: loginu-dotnet (EventPipe profiler, run, env, ef6), integrations
├── samples/             One example per format
└── .github/             CI, releases, issue templates
```

## Principle: all the heavy lifting in Rust, the interface only displays the screen

The interface never receives a whole file. It asks the engine for "rows 1,200 to 1,400 of the
filtered view", in blocks of 200, as the user scrolls (virtualized list). The file size
therefore has no effect on the cost of rendering.

```
 Interface (React)                       Engine (Rust)
 ───────────────────                     ─────────────────────────────────────────
 openView([files])  ──────────────────▶  View: sources, columns, order, filter
 setQuery(search, filters) ───────────▶  parallel recomputation of the filtered view
 getRows(start, count) ───────────────▶  visible rows + highlights
              ◀──────── "view-updated"   watch loop (polling)
```

## Engine (`crates/loginu-core`)

Parsing comes from the **Bestiaire kit** (submodule `vendor/bestiaire`, repository
`MrBiggleux/bestiaire`, `docs/KIT.md`), shared with Baku: the `bestiaire-logparse` crate
(formats, byte-based `LineDecoder`, levels, timestamps, encodings, detection, built-in
profiles, single-event filters, CPU and HAR profiles) is re-exported by `loginu-core` under its
usual modules (`loginu_core::parser`, `formats`…); the interface reads `@bestiaire/log-render`
(Vite / TypeScript alias) for syntax highlighting, levels, durations, built-in profiles
(generated copy of the Rust code) and `<SyntaxText>`. Fix things there, then bump the
submodule. Ingestion also comes from the kit (#75): the `bestiaire-logingest` crate handles
incremental reading of a file or stream (`Source`, progress wired to `progress.rs` through
`ProgressHook`), watched folders, the registry of received streams and, with its `listen`
feature, network listening. `loginu-core` uses it without listening
(`default-features = false`) and re-exports it under its usual modules (`source.rs`,
`stream.rs`, `folder.rs`, `detect.rs`); it keeps progress tracking (`progress.rs`) and views.

| Module                  | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source.rs`             | A file or received stream (read by the kit), or a document fetched by URL (`UrlSource`, read by generations like a stream): incremental reading from the last offset (progress, cancellation, rotation/truncation), decoded by the shared engine's `LineDecoder` (an incomplete final line is shown provisionally).                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `view.rs`               | A view: union of columns, merge of several sources sorted by time (+ per-source offset), incremental filtered view, rows, details, distinct values.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `view.rs` (correlation) | Unified `@correlation` column: first non-empty value among the configured equivalent columns (exact name, or property as `…:name`); `related()` looks for events with the same identifier across the whole view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `group.rs`              | Grouping of the filtered view by a column: positions per group, updated from the end as rows arrive, at most 1,000 groups (rare values are merged).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `stats.rs`              | Statistics: histogram of the filtered view ("round" intervals aligned on local time, errors and warnings per interval).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `export.rs`             | Export of the filtered view or of row ranges (`Span`, per group in a grouped view): plain text, or CSV (UTF-8 BOM, comma separator) of the displayed columns. Written by the engine, without going through the interface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `stream.rs`             | Streams received over the network: bounded in-memory buffers, read by sources like files (`stream://name`); beyond the maximum size, the first half is dropped and views start over (as after a rotation).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `remote.rs`             | Logs fetched by URL (`http(s)://…`): document downloaded into a buffer, read by sources like a file, then followed by a thread as long as a view reads it (5 s; only the tail is requested again with `Range`, overlapping the last bytes received; document replaced: views start over). Costly re-reads (server ignoring `Range`) or failures: spaced out according to the bytes received (2 MiB/s on average) and doubled while nothing changes, from 5 s to 1 min (at most 5 min for a large document): `next_interval`. Shared buffer (`Arc`): copies and comparisons outside the lock. The HTTP transport is provided by the application (`set_fetcher`, `bestiaire-net` in `src-tauri/src/fetch.rs`); without it (Loginu server), URLs are rejected. |
| `folder.rs`             | Watched folders: name patterns (`*.log;*.txt`, case-insensitive), optionally recursive scan, at most 200 files (the most recent). The view rescans them every 2 s and adds new files. "Empty folder" (`View::empty_folder`, desktop application only) deletes every file matching the pattern from disk, with no limit on their number.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `error.rs`              | Structured errors (code, subject, detail), translated by the interface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `sort.rs`               | Grid sorting by a column (`Query::sort`): numbers as numbers, levels by severity, empty values last. Separate display order (`View::sorted`), incoming rows are inserted at their rank; "Newest first" simply reverses the filtered view. Positions exchanged with the interface are display ranks.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `detect.rs`             | Automatic choice of the format of a file, stream or URL among the profiles provided by the interface: reads the beginning, then calls the shared engine's `detect_format_bytes`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `flame.rs`              | View profile: spans aggregated by call path (total time, self time, p50 / p95, errors) and by endpoint, or sampled stacks (`frames`); small nodes merged under "…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Technical choices:

- **One event = one `String` + byte ranges** (`Span`) for its columns: no copy per column.
  Synthesized values (default level, readable timestamp, XML properties) are appended after the
  readable text, which also makes them searchable.
- **`rayon` parallelism**: UTF-8 splitting, main regex, regex columns, filters and counts.
- **Polling rather than system notifications**: one `stat` per file per interval (500 ms by
  default). Reliable on network shares and during rotations, negligible cost.
- **Merge**: new events are appended at the end of the view if they are more recent; otherwise
  (a lagging source), the order is recomputed and the interface reloads the screen.

## Network ingestion (`bestiaire-logingest`, Bestiaire kit)

axum + tokio server, with no dependency on Tauri, shared with the Loginu server and Baku
(`listen` module of the `bestiaire-logingest` crate, #75; formerly `crates/loginu-ingest`):
`POST /ingest[/{source}]` and `POST /api/events/raw` (Seq ingestion API) normalize JSON payloads
into one line per event; the UDP listener files each log4j XML datagram into the stream of its
application (`log4japp`) or of its address. The desktop application starts listening according
to the settings (`start_ingest`, `list_streams`…).

Syslog (`syslog.rs`): UDP (one message per datagram) and TCP (RFC 6587: octet counting or
newline-delimited) on the same port. One `syslog-<ip>` stream per sender, in the engine's
`Syslog5424` format (RFC 5424, and RFC 3164 preceded by its priority); line breaks inside a
message become "⏎" (one event per line).

OpenTelemetry (`otlp.rs`): `POST /v1/traces` and `POST /v1/logs`, on the HTTP port and on a
dedicated OTLP port (4318). Protobuf messages reduced to the fields that are read (`prost`,
without code generation), OTLP/JSON parsed into the same structures, gzip (`flate2`). Each span
and each log becomes a JSON line in the `otel-<service.name>` stream, read by the engine's JSON
decoder: `duration`, `kind`, `status`, `traceId`, `spanId`, `parentSpanId`, attributes. See
[OPENTELEMETRY.md](OPENTELEMETRY.md).

## Loginu server (`crates/loginu-server`)

Windowless axum binary: serves the interface build (`dist/`), the `POST /api/{command}` API (the
desktop application's commands, via `Engine::dispatch` from `loginu-core`), updates as
Server-Sent Events (`GET /api/updates`), a file browser (`/api/list_dir`), downloadable export
(`/api/export`) and `bestiaire-logingest` ingestion. Paths in arguments are checked (`--root`
folders), a token protects everything except `/api/info`, and a view that no browser keeps
alive any more (`/api/keepalive`) is closed after 3 minutes. Native HTTPS with rustls. On the
interface side, `src/lib/backend/http.ts` implements the `Backend` contract (chosen when
`/api/info` responds); `commands.ts` shares the list of commands with `tauri.ts`.

## Tauri layer (`src-tauri`)

`lib.rs` exposes the commands (implemented by `Engine`, `crates/loginu-core/src/engine.rs`) (`open_view`, `set_query`, `get_rows`, `get_entry`,
`position_at`, `error_marks`, `next_error`, `distinct_values`, `histogram`, `set_grouping`, `get_group_rows`, `export_view`, `selection_text`, `read_workspace`, `set_correlation`, `related`…) and starts a watch thread that calls `View::poll()` for each active
view and emits the `view-updated` event.

`fetch.rs` provides the engine with the HTTP transport for logs opened by URL
(`loginu_core::remote`): `bestiaire-net` client (system proxy, local network allowed: the
address is typed by the user), `Range` requests. Per-host authentication (`set_url_auth`,
`url_auth_kinds`): personal token (`Bearer`) or Basic, stored in the keychain
(`bestiaire-secrets`, service `loginu`, account `url:<host>`, JSON), attached to every request
to that host; an HTML response obtained after a redirect (Bamboo or Jenkins login page…) or a
401/403 yields `urlUnauthorized`.

`updates.rs` holds the automatic updates (`tauri-plugin-updater`, taken from Datanuki): commands
`update_status`, `update_check` (latest published release, `latest.json` of
`releases/latest/download/`; plus `CHANGELOG.md` and its translation at the release's tag, read
on raw.githubusercontent.com and returned as is, so the interface splits them by version like
the help's release notes), `update_download` (package downloaded, signature checked against the
public key of `tauri.conf.json`, kept in memory) and `update_install` (install, then restart).
Machine policy `LOGINU_UPDATES=off`; error codes `update*`. Interface: `lib/updates.ts`
(tested), `lib/updateActions.ts`, `store/updates.ts`, `components/updates/`, Settings ›
Updates (`UpdatesTab`).

`datanuki.rs` reads Datanuki's connections (`datanuki_connections`): the `connections.json` file
in its configuration folder (`io.github.mrbiggleux.datanuki`), read-only, and the passwords in
the system keychain (`keyring` crate, same options as Datanuki). `sql_execute` completes a
query that refers to a Datanuki connection (`datanuki` field): the ADO.NET connection string
and password never go through the interface.

`assist.rs` and `ai.rs` hold the AI assistance (disabled by default, see [AI.md](AI.md)). The
layer comes from the Bestiaire kit (`bestiaire-ai`, shared with Gitsune and Makeneko):
providers (Claude, OpenAI, Gemini, OpenAI-compatible local model, OpenAI-compatible endpoint
with a key; GitHub Copilot through its CLI, `bestiaire_ai::copilot`), streamed responses,
`bestiaire-net` HTTP clients, keys in the keychain (`KeyringStore` from `bestiaire-secrets`,
service `loginu`), machine policy `LOGINU_AI`. `assist.rs` keeps the state (`AiState`, `Ai`
service), the commands, the `loginu://ai` event and the conversion of kit errors; `ai.rs` only
keeps Loginu's instructions.

`profiler.rs` launches the `loginu-dotnet` companion, shipped in the resources (`dotnet/`,
launched with `dotnet loginu-dotnet.dll`; a configured path or the PATH overrides it):

- profiler (`profiler_processes`, `profiler_start`, `profiler_stop`, `profiler_sessions`): it
  lists .NET processes, attaches to one of them and sends its stacks to the HTTP ingestion;
- launched applications (`dotnet_launch`, `dotnet_launch_stop`, `dotnet_launches`):
  `loginu-dotnet run --attached` starts the application with the startup hook; closing its
  standard input stops it, along with the application (on Windows as elsewhere);
- one-off commands (`dotnet_env`, `dotnet_ef6`): their output is sent back to the interface.

Loginu stops the companions (input closed or SIGTERM, then forced kill) on request or when it
closes. `npm run dotnet:bundle` publishes the companion into `src-tauri/resources/dotnet/`
(done by `app:build` and by the installer build).

## .NET companions (`dotnet/`)

`Loginu.Profiler` (`loginu-dotnet` tool, .NET 10): live CPU profiler through EventPipe
(`Microsoft.Diagnostics.NETCore.Client`), recorded in 2 s windows, each ending with the runtime
rundown; TraceEvent resolves the `SampleProfiler` stacks into method names, aggregated per
100 ms, thread and stack (`frames`) before sending. See [dotnet/README.md](../dotnet/README.md).

`Loginu.EntityFrameworkCore` (net8.0) and `Loginu.EntityFramework6` (net462, netstandard2.1):
command interceptors, built on a shared core `Loginu.Sql` (net462, netstandard2.0, no NuGet
dependency) that builds the event (masked parameters, current activity read through
reflection) and sends it in the background (bounded queue, HTTP `POST /ingest/{source}` or JSON
lines file).

`Loginu.StartupHook` (netstandard2.0): startup hook of `loginu-dotnet run`
(`DOTNET_STARTUP_HOOKS`). It listens to EF Core's DiagnosticListener (event data read through
reflection: all versions, no reference to EF Core) and installs the EF6 interceptor when EF6
loads. The companion ships these assemblies in `hook/`, and the .NET Framework build of the
interceptor in `ef6/` (copied by `loginu-dotnet ef6 install`, declared in the `.config`).

## Interface (`src`)

| Folder               | Role                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/backend/`       | `Backend` contract; Tauri implementation, and TypeScript demo engine for the browser.                                                                                                                                                                                                                                         |
| `store/`             | Global state (zustand): persisted settings (`settings.ts`) and open views (`views.ts`).                                                                                                                                                                                                                                       |
| `hooks/useRows.ts`   | Loading of visible rows in blocks, with a cache.                                                                                                                                                                                                                                                                              |
| `components/`        | Title bar, toolbar, sources, filters, virtualized table, details, settings.                                                                                                                                                                                                                                                   |
| `lib/rules.ts`       | Conditional formatting, evaluated on the visible rows only.                                                                                                                                                                                                                                                                   |
| `store/tabGroups.ts` | Tab groups (Chromium-style): pure move and grouping functions, tested on their own.                                                                                                                                                                                                                                           |
| `store/workspace.ts` | Workspaces: session reopened at startup, `.loginu.json` files (format and relative paths in `lib/workspaceFile.ts`); recent items in `store/recent.ts`.                                                                                                                                                                       |
| `store/layout.ts`    | Panel layout (persisted): zone sizes, docking, share of the Details panel. Docking model taken from Makeneko in `lib/docking.ts` (pure, tested functions): left, right, below the grid (`bottom`) and bottom of the window (`footer`) zones, each made of tab groups stacked or side by side, closed panels, collapsed zones. |
| `help/`              | Built-in help: typed topics and blocks (`types.ts`), content per language (`fr.ts`, `en.ts`), search and formatting (`index.ts`); displayed by `components/help/HelpDialog.tsx`.                                                                                                                                              |
| `components/dock/`   | Docking: Panels menu in the title bar (`PanelsMenu.tsx`), Visual Studio-style zones and drop guides (`Dock.tsx`), tab drag and drop (`store/drag.ts`), `panels.tsx` registry.                                                                                                                                                 |
| `components/panels/` | Panel contents: Sources (grouped by format), event Details, Statistics, Trace (waterfall of a request: `View::trace` on the engine side, tree and critical path in `lib/trace.ts`), Profile, Bookmarks, AI analyses.                                                                                                          |

### Themes and syntax highlighting

Colors are only CSS variables. `styles/themes.css` defines each palette
(`[data-palette='darcula']`: surfaces, text, accent, levels, `--syn-*`) and each family
(`[data-kind='dark']`: source and tab group colors, native controls); `hooks/useTheme.ts` sets
both attributes on `<html>`, and the cards in the settings set them on their preview. To add a
theme: one block in `themes.css`, one line in `lib/themes.ts`.

Accent: the teal of the icon background for the Loginu themes (`#22b3c9` in dark, darker in
light to stay readable on white). `--on-accent` is the color of text laid on the accent
(buttons, badges): set by the palette, computed for a custom accent (`lib/color.ts`, WCAG
contrast). High-contrast themes (`highContrast` in `lib/themes.ts`): also chosen when the
system asks for it (`prefers-contrast: more`, `forced-colors`), unless configured otherwise;
they keep their accent and mark the focus.

`lib/syntax.ts` highlights the text of the Details panel (JSON, call stacks, exceptions, values)
in a single linear pass per line, capped at 100,000 characters; `components/SyntaxText.tsx`
overlays the search results on it.

### AI assistance

`store/ai.ts` prepares what is sent to the model: event lines (`lib/aiContext.ts`) passed
through `redact` from `@bestiaire/ai` (secrets masked), then follows the stream
(`store/assist.ts`, `streamAi`). The model catalog, prices (`formatPrice`, interface language),
the language of the instructions and response parsing also come from `@bestiaire/ai`
(`lib/assist.ts`). Explanation in the Details panel (`components/ai/EventExplanation.tsx`),
natural-language search and analyses from the ✨ button in the toolbar (`AiMenu.tsx`), analyses
panel (`components/panels/AnalysisPanel.tsx`), whose history is kept from one session to the
next (`useAnalyses`, list bounded by `lib/analyses.ts`). Suggested filters are checked by
`lib/aiFilters.ts` before being applied. When disabled, none of these components displays
anything.

### ".NET application" wizard

`components/dotnet/DotnetDialog.tsx` (state: `store/dotnet.ts`) calls the `dotnet_*` commands of
the `Backend` contract; `store/streams.ts` enables HTTP ingestion when needed
(`ensureHttpIngest`) and opens streams on their first event (`openStreamWhenReady`).

### Special columns of multi-source views

`@source` (unique file name) and `@parser` (name of the format chosen for the file) are columns
computed by `view.rs`. They can be filtered like any other: the Sources panel uses them to hide
a source or a whole format ("filter by parser").

### Adding a panel

1. Add its identifier to `PANEL_IDS` (`lib/docking.ts`) and its default place in
   `DEFAULT_DOCKING` (a saved layout receives it at that place: `normalizeDocking`).
2. Register it in `components/dock/panels.tsx` (title, icon, component receiving the active tab
   and its docking zone). The panel may be stacked with others or narrow: adapt its layout to
   the available space (see `useDetailLayout` in `DetailPanel.tsx`).

## Planned changes

The "view = several sources" model is designed to accommodate sources other than files: streams
received over the network (HTTP, UDP, syslog, OpenTelemetry), Entity Framework queries, CPU
profiles… See the `area: integrations` issues.
