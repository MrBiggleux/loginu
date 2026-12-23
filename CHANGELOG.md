# Changelog

## [0.7.1](https://github.com/MrBiggleux/loginu/compare/v0.7.0...v0.7.1) (2026-12-23)


### 🐛 Fixes

* **tauri:** installers published again (missing from 0.7.0) ([#36](https://github.com/MrBiggleux/loginu/issues/36)) ([37bcde5](https://github.com/MrBiggleux/loginu/commit/37bcde54bade1133134137d5698c3a01ffabe54e))

## [0.7.0](https://github.com/MrBiggleux/loginu/compare/v0.6.1...v0.7.0) (2026-12-23)


### ✨ New features

* **dotnet:** the .NET companion runs on .NET 10 and needs the .NET 10 runtime or later ([#33](https://github.com/MrBiggleux/loginu/issues/33)) ([606a6f3](https://github.com/MrBiggleux/loginu/commit/606a6f34892bb22869b5471cca223636d35f3fd1))


### 📦 Build and dependencies

* Bump the npm group across 1 directory with 15 updates ([#22](https://github.com/MrBiggleux/loginu/issues/22)) ([c640ed3](https://github.com/MrBiggleux/loginu/commit/c640ed3851489bbd46340f5149b2c506607354ac))
* Bump the nuget group with 9 updates ([#28](https://github.com/MrBiggleux/loginu/issues/28)) ([cfc55db](https://github.com/MrBiggleux/loginu/commit/cfc55db3c6e05261f731b686dba4e896c166f496))

## [0.6.1](https://github.com/MrBiggleux/loginu/compare/v0.6.0...v0.6.1) (2026-12-22)


### 🐛 Fixes

* **sql:** SQL detection no longer freezes the interface on some messages ([#30](https://github.com/MrBiggleux/loginu/issues/30)) ([36edc50](https://github.com/MrBiggleux/loginu/commit/36edc500f3407ae9cb459ed34d0a4410f8afb44c))

## [0.6.0](https://github.com/MrBiggleux/loginu/compare/v0.5.0...v0.6.0) (2026-12-22)


### ✨ New features

* automatic updates from the GitHub releases ([#23](https://github.com/MrBiggleux/loginu/issues/23)) ([3080e79](https://github.com/MrBiggleux/loginu/commit/3080e791c5213d855c2b117a6a1ebaadb519c8c3))
* **macos:** application and server signed and notarized by Apple ([#24](https://github.com/MrBiggleux/loginu/issues/24)) ([eb21767](https://github.com/MrBiggleux/loginu/commit/eb217670582f0624f9a3bd69c014dc5ffcbced83))

## [0.5.0](https://github.com/MrBiggleux/loginu/compare/v0.4.0...v0.5.0) (2026-12-21)


### ✨ New features

* **help:** release notes in English, translated into French ([1a060da](https://github.com/MrBiggleux/loginu/commit/1a060da1a3614fcb997d83aacae336fad222382b))
* **url:** warn when credentials would be sent unencrypted (http://) ([6c4fd09](https://github.com/MrBiggleux/loginu/commit/6c4fd092191d45cb2d10e6dc0f4b1bb9385ce67a))


### ⚡ Performance

* **url:** less frequent re-reads when the server ignores Range ([b0e4280](https://github.com/MrBiggleux/loginu/commit/b0e42801b5626ff25a29620360d8d64c8fe82fc8))


### 📚 Documentation

* releases built on Actions, PUBLICATION_LOCALE optional ([#19](https://github.com/MrBiggleux/loginu/issues/19)) ([352db67](https://github.com/MrBiggleux/loginu/commit/352db679775939a33dca42adb8a2840eaa91196a))


### 📦 Build and dependencies

* **deps:** security updates of cookie, vite, eslint and typescript-eslint ([#21](https://github.com/MrBiggleux/loginu/issues/21)) ([da9634d](https://github.com/MrBiggleux/loginu/commit/da9634dfc7fded49d9394b2c176767914848476c))
* **publication:** publication script shared by the whole suite ([00d1213](https://github.com/MrBiggleux/loginu/commit/00d121350a02bb8ba1fbf4ae200b01889459c585))

## [0.4.0](https://github.com/MrBiggleux/loginu/compare/v0.3.0...v0.4.0) (2026-11-25)


### ✨ New features

* **url:** per-host authentication for logs opened by URL ([5221a8f](https://github.com/MrBiggleux/loginu-archive/commit/5221a8fae73ca1efc1d3a8e0caba708f1793b9c5))
* **ai:** “OpenAI-compatible” provider taken from Kodama ([971e047](https://github.com/MrBiggleux/loginu-archive/commit/971e047de0244be4823c5ec81437bb3708f27c2b))
* logs by URL, Bestiaire kit, up-to-date dependencies and manual CI ([#78](https://github.com/MrBiggleux/loginu-archive/issues/78)) ([4715f27](https://github.com/MrBiggleux/loginu-archive/commit/4715f27dd1759efeac7c95205b0ae36203e07ee8))
* context menus of the Sources panel, Panels button and Copilot sign-in with a device code ([#70](https://github.com/MrBiggleux/loginu-archive/issues/70)) ([b15aed1](https://github.com/MrBiggleux/loginu-archive/commit/b15aed1d7c593f902f7ffec8d070348af3cbc130))
* open and follow logs by URL ([6c441f3](https://github.com/MrBiggleux/loginu-archive/commit/6c441f36a762dc754295abcf0166339ca96c79bf))
* **publication:** publish a version yourself for the Bestiaire site ([3200e6d](https://github.com/MrBiggleux/loginu-archive/commit/3200e6da294e1311552762536c0117f38540a995))


### 🐛 Fixes

* **panels:** empty panel message stays visible even in a small panel ([4d980dc](https://github.com/MrBiggleux/loginu-archive/commit/4d980dcd6b7b2d5f0714f6367d3bc1519ca3069e))
* **ai:** never check an “OpenAI-compatible” key with another provider ([d1cbe0a](https://github.com/MrBiggleux/loginu-archive/commit/d1cbe0a037147ff6ec32368e930df5119488b392))


### ♻️ Refactoring

* **ai:** AI layer taken from the Bestiaire kit (bestiaire-ai, @bestiaire/ai) ([5b783b6](https://github.com/MrBiggleux/loginu-archive/commit/5b783b6ad6070872bad7ef0e31c95825a9fbdc81))
* **core:** byte decoder, detection on bytes and built-in profiles in the engine ([0239938](https://github.com/MrBiggleux/loginu-archive/commit/023993800e5efd0c0d800319f3760a1ef6a3a696))
* Bestiaire kit merged with reading logs by URL ([f414b57](https://github.com/MrBiggleux/loginu-archive/commit/f414b579c7ab3d32890115f6b8c7d40040548718))
* **ingest:** log reception taken from the kit (bestiaire-logingest) ([0cbf3e2](https://github.com/MrBiggleux/loginu-archive/commit/0cbf3e299ca774d308f034d6a43fba584bc2e907))


### 📦 Build and dependencies

* Bump Microsoft.Data.SqlClient and 5 others ([9054c34](https://github.com/MrBiggleux/loginu-archive/commit/9054c345f68527447ad33d95321eb3c57da52d92))
* Bump the cargo group across 1 directory with 4 updates ([4962776](https://github.com/MrBiggleux/loginu-archive/commit/4962776aa8410d148e575debc5676bfa9bc33b59))
* Bump the npm group across 1 directory with 9 updates ([95c255e](https://github.com/MrBiggleux/loginu-archive/commit/95c255e82a4e3600dae79274b347c004ea6f35b8))
* **kit:** log parsing engine and rendering taken from the Bestiaire kit ([6e6cf01](https://github.com/MrBiggleux/loginu-archive/commit/6e6cf013eb64b98d17d0d8de2e59616871ae3b55))
* **dotnet:** .NET companions' version maintained by release-please ([#67](https://github.com/MrBiggleux/loginu-archive/issues/67)) ([e8db2d4](https://github.com/MrBiggleux/loginu-archive/commit/e8db2d4ad7734fae3c7a6adb07c29502162c23b3))

## [0.3.0](https://github.com/MrBiggleux/loginu/compare/v0.2.0...v0.3.0) (2026-10-25)


### ⚠ BREAKING CHANGES

* the Docker image becomes ghcr.io/mrbiggleux/loginu-server and the binaries loginu-server / loginu-dotnet; the .NET packages are named Loginu.* (namespaces and types renamed: AddLoggy → AddLoginu, LoggySqlOptions → LoginuSqlOptions).

### ✨ New features

* AI helpers, high contrast themes, teal accent and the Loginu name everywhere ([#61](https://github.com/MrBiggleux/loginu-archive/issues/61)) ([5f0748d](https://github.com/MrBiggleux/loginu-archive/commit/5f0748d9f164334d4a84d7d2dff6c03f45899065))
* **ai:** history of analyses in a panel of its own ([5f0748d](https://github.com/MrBiggleux/loginu-archive/commit/5f0748d9f164334d4a84d7d2dff6c03f45899065))
* Loginu icon on a teal background, lighter CI (no Intel macOS) ([#58](https://github.com/MrBiggleux/loginu-archive/issues/58)) ([dc87baf](https://github.com/MrBiggleux/loginu-archive/commit/dc87bafd4e17a98c93a1bd89767df1e65401b4c7))

## [0.2.0](https://github.com/MrBiggleux/loginu/compare/loggy-v0.1.0...v0.2.0) (2026-10-20)


### ✨ New features

* start page with workspaces and recent files ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* built-in help, getting started and integration guides ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* cancel long openings ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* “.NET application” wizard — EF Core and EF6 queries, console and profile of an application without changing its code ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* progress of long openings (progress bar) ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* timeline above the log grid ([#22](https://github.com/MrBiggleux/loginu-archive/issues/22)) ([61d4a4a](https://github.com/MrBiggleux/loginu-archive/commit/61d4a4af2373b45ae924e10933a96ea11bf4c208))
* correlation columns chosen in one click ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* syntax highlighting in the Details panel (JSON, stack traces, exceptions, values) ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* workspaces, restored session and recent items ([#4](https://github.com/MrBiggleux/loginu-archive/issues/4)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* export of the filtered view and copy of several rows ([#8](https://github.com/MrBiggleux/loginu-archive/issues/8)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* favorites among recent files, folders and workspaces ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* SQL Server ERRORLOG format and reading of UTF-16 files ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* journalctl -o export format ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* journalctl -o json-pretty format and indented JSON objects over several lines ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* journalctl -o short-iso format and rsyslog with ISO dates ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* journald format (journalctl -o json) ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* Syslog RFC 5424 format ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* Docker, Kubernetes CRI, logfmt, GELF and server log formats ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* log4net and ASP.NET Core console formats ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* tab groups and grouping of entries by column ([#20](https://github.com/MrBiggleux/loginu-archive/issues/20)) ([f1abdf1](https://github.com/MrBiggleux/loginu-archive/commit/f1abdf13a6d940725842171780222663a46ac828))
* import of CPU profiles (speedscope, Chrome trace, cpuprofile) ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* tooltip with the full path of recent items ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* reading of Windows-1252 files ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* Docker lines split beyond 16 KB joined back together ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* loggy-dotnet run, env and ef6 install, companion shipped with the application ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* context menu on the grid's column headers ([4452189](https://github.com/MrBiggleux/loginu-archive/commit/44521892108b835bc9800394b3630b5a1bc414b6))
* focus mode of the event list ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* levels harmonized across all formats ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* adaptive Details panel, adjustable splitter ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* Profile panel, flame graph of traces and statistics per endpoint ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* Trace panel, waterfall of a request ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* panels stacked in the same dock zone ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* live .NET CPU profiler (loggy-dotnet companion) ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* log reception over HTTP and UDP, and JSON format (one line per event) ([#1](https://github.com/MrBiggleux/loginu-archive/issues/1)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* OpenTelemetry reception (OTLP/HTTP) of traces and logs ([41a8330](https://github.com/MrBiggleux/loginu-archive/commit/41a8330ba8390474e60ac4e143b7c50fa8fea2b2))
* network syslog reception over UDP and TCP ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* Entity Framework SQL queries (EF Core and EF6) in Loggy ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* Loggy server with a web interface, over HTTP or HTTPS ([#24](https://github.com/MrBiggleux/loginu-archive/issues/24)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* OpenTelemetry spans in the grid (duration, rules, order) ([41a8330](https://github.com/MrBiggleux/loginu-archive/commit/41a8330ba8390474e60ac4e143b7c50fa8fea2b2))
* follow a correlation identifier across sources ([#3](https://github.com/MrBiggleux/loginu-archive/issues/3)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* complete themes (Darcula, IntelliJ, One Dark, Nord, Solarized, GitHub) in light and dark ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* dock zone at the bottom of the window, across the full width ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))


### 🐛 Fixes

* application startup on a machine without a default Rust toolchain ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* compact “hidden sources” filter that can always be removed ([1d22b96](https://github.com/MrBiggleux/loginu-archive/commit/1d22b9690b8837e6895eff0ecfca65073f5d67a3))
* row backgrounds cover the full width when the grid is narrow ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* both columns of the start page have the same height ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* context menu entries no longer overflow when the value is long ([4452189](https://github.com/MrBiggleux/loginu-archive/commit/44521892108b835bc9800394b3630b5a1bc414b6))
* “is one of” list on the correlation column, with search ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* Loggy.Sql without NuGet dependencies, deployable as is on .NET Framework ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* navigation in the help on Windows (WebView2) ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* Serilog CLEF TraceId and SpanId linked to traces ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* a merged panel group takes the full width of its zone again ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* an empty tab shows the start page full screen, without the panels ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* a rendering error no longer blanks the whole window ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))


### 📦 Build and dependencies

* Bump @types/node ([#26](https://github.com/MrBiggleux/loginu-archive/issues/26)) ([80cb5af](https://github.com/MrBiggleux/loginu-archive/commit/80cb5af694b5d88f3d36f154746593594a78b366))
* Bump the cargo group across 1 directory with 2 updates ([#45](https://github.com/MrBiggleux/loginu-archive/issues/45)) ([ad8acf9](https://github.com/MrBiggleux/loginu-archive/commit/ad8acf942dbb652b180ca1fdfabb57c471da575a))
* Entity Framework integrations keep EF Core 8 as the minimum version ([444ecf4](https://github.com/MrBiggleux/loginu-archive/commit/444ecf441ee2a0a2ba36b5e900e322553a044a61))
* TraceEvent 4.0 for the .NET profiler ([444ecf4](https://github.com/MrBiggleux/loginu-archive/commit/444ecf441ee2a0a2ba36b5e900e322553a044a61))

## 0.1.0 (2026-10-19)


### ✨ New features

* first version of Loggy, a cross-platform log viewer ([#11](https://github.com/MrBiggleux/loginu-archive/issues/11)) ([eff47b7](https://github.com/MrBiggleux/loginu-archive/commit/eff47b7e68e31ef76ad36d5056c5211dcd9815cf))
