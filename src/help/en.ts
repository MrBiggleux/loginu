import type { HelpContent } from './types';

/** Help in English. */
export const en: HelpContent = {
  title: 'Help',
  search: 'Search the help…',
  noResults: 'No topic matches.',
  groups: { use: 'Using Loggy', integrate: 'Integrating your logs' },
  copy: 'Copy',
  copied: 'Copied',
  shortcuts: {
    head: ['Action', 'Shortcut'],
    open: 'Open files',
    openInTab: 'Add files to the current view',
    newTab: 'New tab',
    search: 'Search the view',
    settings: 'Settings',
    saveWorkspace: 'Save the workspace',
    saveWorkspaceAs: 'Save the workspace as…',
    focus: 'Focus mode: the event list full screen (Esc to go back)',
    help: 'Help',
    extra: [
      ['Select several rows', 'Shift + click, {mod} + click'],
      ['Close a menu, the help or the settings', 'Esc'],
      ['Cancel a long opening (files, workspace)', 'Esc'],
      ['Zoom in a trace waterfall', '{mod} + wheel'],
      ['Drop files into the current view', 'Hold Shift while dropping'],
    ],
  },
  topics: {
    start: {
      title: 'Getting started',
      summary: 'Open files and folders, merge sources, get your session back.',
      keywords: 'open file folder tab view merge workspace drag drop',
      blocks: [
        {
          type: 'p',
          text: 'Loggy reads your log files in place, without copying or importing them: even a multi-GB file opens in seconds, and appended lines show up live.',
        },
        {
          type: 'steps',
          items: [
            '**Open**: “Open” button ({mod} + O), or drag and drop files onto the window. Each file’s format is detected automatically.',
            '**Follow a folder**: its current and future files (rotation, one file per day) are added to the view, by pattern (`*.log;*.txt`).',
            '**Merge**: files opened together form a single view sorted by time, ideal to follow a request across services. The “Source” column tells where each line comes from.',
            '**Tabs**: one view per tab; right-click to rename, group or color them.',
          ],
        },
        {
          type: 'tip',
          text: 'A file split the wrong way? Change its format in the Sources panel (click the source), or create your own in Settings → Formats (see [Formats and columns](#formats)).',
        },
        { type: 'h', text: 'Getting your work back' },
        {
          type: 'list',
          items: [
            'Tabs, filters and formats are reopened at startup.',
            '**Workspaces** ({mod} + S): a `.loggy.json` file with the sources (relative paths) and filters, to share with your team.',
            'The home screen lists workspaces, favorites (star) and recent files.',
          ],
        },
        { type: 'h', text: 'Panels' },
        {
          type: 'p',
          text: 'Sources, Detail, Statistics and Trace go to the left, the right, below the grid (same width as the grid) or at the bottom of the window (full width, like in Visual Studio): drag their tab to another area, or onto the edge of another panel to stack them. A panel’s “…” menu offers the same moves.',
        },
      ],
    },
    search: {
      title: 'Search and filter',
      summary: 'Full-text search, column filters, timeline, grouping and export.',
      keywords: 'search regex filter column level timeline period group export csv',
      blocks: [
        {
          type: 'list',
          items: [
            '**Search** ({mod} + F): in the whole text of events, properties included. `Aa` (case) and `.*` (regular expression) buttons.',
            '**Levels**: the INFO, WARN, ERROR chips of the toolbar filter in one click. Levels of every format are harmonized (`Information`, `INF`, `fail`, `W`… become INFO, ERROR, WARN).',
            '**Column filters**: right-click a cell → “Filter on…” or “Exclude…”, or the “+ Filter” button (equals, contains, regex, list of values, greater than…). Example: `duration > 500` for slow requests.',
            '**Period**: drag on the timeline to keep only a time range; right-click a row → “30 s window around”.',
            '**Group** by column (logger, route, user…) to count and browse by value.',
          ],
        },
        {
          type: 'p',
          text: '**Export**: the filtered view as plain text or CSV (export button), or the selected rows to the clipboard.',
        },
        {
          type: 'tip',
          text: 'Formatting rules (Settings → Formatting) color rows or cells: errors, SQL queries, slow spans… They only change the display, without hiding rows.',
        },
      ],
    },
    correlate: {
      title: 'Follow a request',
      summary: 'Correlation identifiers, “Follow this identifier” and the waterfall of a trace.',
      keywords:
        'correlation correlationId traceId requestId trace waterfall span follow profile flame graph endpoint p95',
      blocks: [
        {
          type: 'p',
          text: 'A single request leaves traces in several files and services. Loggy links them by their identifier: `traceId`, `correlationId`, `X-Correlation-Id`, `requestId`… (list set in Settings → Columns).',
        },
        {
          type: 'list',
          items: [
            'The **Correlation** column shows this identifier, whatever its name in each source.',
            'The **Detail** panel lists the other events with the same identifier, with their time offset.',
            'Right-click → **Follow this identifier**: keep only the events containing it, across all sources.',
            'Right-click → **Show the trace**: the request waterfall in the Trace panel.',
          ],
        },
        { type: 'h', text: 'The Trace panel' },
        {
          type: 'p',
          text: 'OpenTelemetry spans (requests, HTTP calls, SQL queries) are nested on a timeline with their duration; the trace’s logs are dots placed at their time. The **critical path** outlines the spans that make the total duration. Hover: span details (full SQL query, exception); click: select in the grid; {mod} + wheel: zoom.',
        },
        {
          type: 'tip',
          text: 'To get spans, the application must export its OpenTelemetry traces to Loggy: see [OpenTelemetry (.NET)](#opentelemetry). Without spans, the panel already shows the logs with the same `traceId`.',
        },
        { type: 'h', text: 'The Profile panel' },
        {
          type: 'p',
          text: 'Where time goes **across all requests**, not just one: the spans of the filtered view (period chosen on the timeline, filters) are cumulated by call path.',
        },
        {
          type: 'list',
          items: [
            '**Flame graph**: a call’s width is its total time; click to zoom, search to highlight (and measure the share of) a call, colors by operation type or by service.',
            '**Call tree**: total time, self time (excluding child calls), call count and p95, sortable; the most expensive path is expanded.',
            '**Endpoints**: calls, mean, p50, p95, max and error rate per incoming request; a click lists the slowest requests, to open in the Trace panel.',
          ],
        },
      ],
    },
    formats: {
      title: 'Formats and columns',
      summary: 'Recognized formats, creating a regex format, computed columns.',
      keywords: 'format parser regex column pattern named group multiline detection',
      blocks: [
        {
          type: 'p',
          text: 'Loggy recognizes about forty formats automatically: log4net, NLog, Serilog, ASP.NET Core console, IIS (W3C), SQL Server, JSON (CLEF, pino, GELF, Docker, journald), syslog, logfmt, Kubernetes, Nginx, Apache, PostgreSQL, MySQL, Spring Boot, Python… Examples of each format are in the project’s `samples/` folder.',
        },
        {
          type: 'tip',
          text: '**CPU profiles**: a speedscope file (`dotnet-trace convert --format speedscope`, py-spy), Chrome trace or `.cpuprofile` (Node, DevTools) opens like a log; its stacks are shown in the **Profile** panel (flame graph, call tree), filterable by thread.',
        },
        { type: 'h', text: 'Creating a format' },
        {
          type: 'steps',
          items: [
            'Settings → Formats → “New format”.',
            'Write a pattern whose **named groups** become columns: `(?<timestamp>…)`, `(?<level>…)`, `(?<message>…)`.',
            'Turn on “multiline” if an event can span several lines (stack traces): lines that don’t match are attached to the previous one.',
            'Test on a sample, then “Apply to open views”.',
          ],
        },
        {
          type: 'code',
          title: 'Example: 2026-10-19 09:41:02.123 [WARN] Orders - Low stock',
          code: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \[(?<level>\w+)\] (?<logger>\S+) - (?<message>.*)$`,
        },
        {
          type: 'tip',
          text: '**Regex columns**: extract a value from the message (order id, duration…) without changing the main pattern, for example `user=(?<value>\\w+)`.',
        },
      ],
    },
    shortcuts: {
      title: 'Keyboard shortcuts',
      summary: 'Loggy’s shortcuts, for your system.',
      keywords: 'keyboard shortcut key',
      blocks: [{ type: 'shortcuts' }],
    },
    server: {
      title: 'Loggy server (web interface)',
      summary: 'Browse a server’s logs from a web browser, without accessing it directly.',
      keywords: 'server web browser docker token https remote',
      blocks: [
        {
          type: 'p',
          text: '`loggy-server` is Loggy without a window: it serves the same interface in a browser, reads the server’s allowed folders and receives logs sent over the network (HTTP, UDP, syslog, OpenTelemetry).',
        },
        {
          type: 'code',
          title: 'Command line',
          code: `loggy-server --listen 0.0.0.0:8443 --tls-cert cert.pem --tls-key key.pem \\
  --root /var/log --token "$LOGGY_TOKEN" --udp 0.0.0.0:7071 --syslog 0.0.0.0:514`,
        },
        {
          type: 'code',
          title: 'Docker',
          code: `docker run -d -p 8080:8080 -p 514:5514/udp -p 514:5514/tcp \\
  -v /var/log:/logs:ro -e LOGGY_TOKEN=change-me ghcr.io/mrbiggleux/loggy-server`,
        },
        {
          type: 'list',
          items: [
            '**Access**: only `--root` folders are readable; with `--token`, the interface, the API and HTTP reception require the token (`Authorization: Bearer`).',
            '**Reception**: applications send their logs and traces to the server instead of writing files (see the integration guides).',
            'Every option has its environment variable (`LOGGY_LISTEN`, `LOGGY_ROOTS`…): `loggy-server --help`.',
          ],
        },
      ],
    },
    overview: {
      title: 'Choosing an integration',
      summary: 'Files read in place or logs sent to Loggy: which method for which need.',
      keywords: 'integration network file http udp syslog otlp port',
      blocks: [
        {
          type: 'p',
          text: 'Two ways to give your logs to Loggy, which combine in a single view:',
        },
        {
          type: 'table',
          head: ['Method', 'For', 'Address'],
          rows: [
            ['Files', 'Anything already writing files; no change needed', '—'],
            ['HTTP (JSON, Seq)', 'Serilog (Seq sink), scripts, `curl`', '{http}'],
            ['OpenTelemetry', 'Traces and logs from .NET, Java, Node, Python', '{otlp}'],
            ['UDP log4j XML', 'log4net, NLog', 'port {udpPort}'],
            ['Syslog UDP / TCP', 'Linux, rsyslog, network devices', 'port {syslogPort}'],
          ],
        },
        {
          type: 'p',
          text: 'Reception is set in Settings → Network reception (off by default). Each sender becomes a **stream**, listed on the home screen and opened in a view like a file.',
        },
        {
          type: 'tip',
          text: 'To see request waterfalls (Trace panel), use OpenTelemetry. To link these traces to logs written in files, have your logging library write the `TraceId`: each guide explains how.',
        },
      ],
    },
    serilog: {
      title: 'Serilog',
      summary: 'Text or JSON (CLEF) files, and direct sending to Loggy with the Seq sink.',
      keywords: 'serilog clef compactjsonformatter seq sink file .net',
      blocks: [
        { type: 'h', text: 'JSON file (recommended)' },
        {
          type: 'p',
          text: 'The compact format (CLEF) keeps every property of the event, each as a column in Loggy, and the request’s `TraceId` (Serilog 3.1 and later).',
        },
        {
          type: 'code',
          title: 'Program.cs — packages Serilog.Sinks.File, Serilog.Formatting.Compact',
          code: `Log.Logger = new LoggerConfiguration()
    .Enrich.FromLogContext()
    .WriteTo.File(new CompactJsonFormatter(), "logs/app-.clef",
        rollingInterval: RollingInterval.Day)
    .CreateLogger();`,
        },
        { type: 'h', text: 'Text file' },
        {
          type: 'p',
          text: 'Serilog’s default template is recognized (“Serilog (file)”):',
        },
        {
          type: 'code',
          code: `.WriteTo.File("logs/app-.log", rollingInterval: RollingInterval.Day,
    outputTemplate: "{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} [{Level:u3}] {Message:lj}{NewLine}{Exception}")`,
        },
        { type: 'h', text: 'Sending directly to Loggy' },
        {
          type: 'p',
          text: 'Loggy mimics Seq’s ingestion API: the Seq sink works with no other setting (HTTP reception on).',
        },
        {
          type: 'code',
          title: 'Package Serilog.Sinks.Seq',
          code: `.WriteTo.Seq("{http}")
// Protected Loggy server: .WriteTo.Seq("https://loggy-server", apiKey: "<token>")`,
        },
        {
          type: 'tip',
          text: 'For a named stream: `{http}/api/events/raw?source=my-api` (otherwise, one stream per sender address).',
        },
      ],
    },
    mel: {
      title: 'ILogger and ASP.NET Core',
      summary: 'Simple or JSON console (Microsoft.Extensions.Logging), redirected to a file.',
      keywords: 'ilogger microsoft.extensions.logging console json asp.net core dotnet',
      blocks: [
        {
          type: 'p',
          text: 'Without any extra library, `ILogger` logs go to the console: Loggy reads this output as soon as it is written to a file (Windows service, container, `journald`, `> app.log` redirection).',
        },
        { type: 'h', text: 'Readable console' },
        {
          type: 'code',
          title: 'Program.cs',
          code: `builder.Logging.AddSimpleConsole(o =>
{
    o.TimestampFormat = "yyyy-MM-dd HH:mm:ss.fff ";
    o.IncludeScopes = true;   // "=>" scopes in a scope column
});`,
        },
        {
          type: 'p',
          text: 'Recognized format: “ASP.NET Core console” (`info: Category[EventId]`, indented message).',
        },
        { type: 'h', text: 'JSON console' },
        {
          type: 'code',
          code: `builder.Logging.AddJsonConsole(o => o.IncludeScopes = true);`,
        },
        {
          type: 'p',
          text: 'One JSON line per event: timestamp, level, category and state (message parameters) become columns.',
        },
        {
          type: 'tip',
          text: 'For request waterfalls and logs linked to traces without files, export with OpenTelemetry instead: see [OpenTelemetry (.NET)](#opentelemetry).',
        },
      ],
    },
    opentelemetry: {
      title: 'OpenTelemetry (.NET)',
      summary: 'Traces (requests, HTTP, SQL) and ILogger logs sent to Loggy over OTLP.',
      keywords: 'opentelemetry otlp trace span tracing aspnetcore sqlclient httpclient activity',
      blocks: [
        {
          type: 'p',
          text: 'OpenTelemetry is .NET’s tracing standard: each incoming request, outgoing HTTP call and SQL query becomes a **span** with its duration. Loggy receives them over OTLP/HTTP at {otlp} and shows them in the grid and the Trace panel.',
        },
        {
          type: 'code',
          title: 'Packages',
          code: `dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.SqlClient`,
        },
        {
          type: 'code',
          title: 'Program.cs',
          code: `builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("my-api"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()   // endpoints: route, status, duration
        .AddHttpClientInstrumentation()   // outgoing HTTP calls
        .AddSqlClientInstrumentation()    // SQL queries
        .AddSource("Acme.Orders")         // your business spans
        .AddOtlpExporter())
    .WithLogging(l => l.AddOtlpExporter()); // ILogger logs, linked to traces`,
        },
        {
          type: 'code',
          title: 'Environment variables (or launchSettings.json)',
          code: `OTEL_EXPORTER_OTLP_ENDPOINT={otlp}
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Protected Loggy server:
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>`,
        },
        {
          type: 'tip',
          text: '.NET’s default protocol is gRPC, which Loggy doesn’t receive yet: keep `http/protobuf`. With an endpoint in code, give the full address (`{otlp}/v1/traces`) and `Protocol = OtlpExportProtocol.HttpProtobuf`.',
        },
        { type: 'h', text: 'Measuring a method' },
        {
          type: 'code',
          code: `private static readonly ActivitySource Source = new("Acme.Orders");

using var activity = Source.StartActivity("ComputeDiscount");
activity?.SetTag("order.id", id);`,
        },
        {
          type: 'p',
          text: 'ASP.NET on .NET Framework (4.6.2 and later): `OpenTelemetry.Instrumentation.AspNet` package and `Sdk.CreateTracerProviderBuilder()` in `Global.asax` (details in `docs/OPENTELEMETRY.md`).',
        },
      ],
    },
    profiler: {
      title: 'Live .NET profiler',
      summary:
        'Where a .NET application spends its CPU time, without changing its code or restarting it.',
      keywords: 'profiler cpu eventpipe dotnet-trace flame graph sampling loggy-dotnet speedscope',
      blocks: [
        {
          type: 'p',
          text: 'The **loggy-dotnet** companion attaches to a .NET process (Core 3 and later) through its diagnostic port — same user, no administrator rights — and samples every thread’s stack about every millisecond. The stacks reach Loggy through HTTP reception, and the **Profile** panel shows their flame graph, next to the logs and traces of the same period.',
        },
        {
          type: 'tip',
          text: 'The companion ships with Loggy: the machine only needs the .NET 8 runtime or later. To use it elsewhere (server): `dotnet pack dotnet/src/Loggy.Profiler -c Release`, then `dotnet tool install --global loggy-dotnet --add-source dotnet/nupkg`.',
        },
        { type: 'h', text: 'Profiling from Loggy' },
        {
          type: 'steps',
          items: [
            '**Profile** panel (or received streams) → **Profile .NET**: the list of the machine’s .NET processes; HTTP reception turns on if needed.',
            '**Profile**: the view of the `profile-<process>-<pid>` stream opens with the first stacks (2 s); **Stop** to finish.',
          ],
        },
        { type: 'h', text: 'From the command line (server)' },
        {
          type: 'code',
          title: 'To the desktop application or a loggy-server',
          code: 'loggy-dotnet ps\nloggy-dotnet profile --pid 1234 --loggy {http}\nloggy-dotnet profile --pid 1234 --output profile.jsonl --duration 30',
        },
        {
          type: 'list',
          items: [
            '`--window 2`: window length (stacks are sent at its end); `--duration 60`: automatic stop.',
            '`--waits`: also keeps waiting threads (locks, I/O, idle pool) — useful for a request’s time, misleading for CPU.',
            '`--token` (or `LOGGY_TOKEN`): token of a protected loggy-server.',
          ],
        },
        {
          type: 'tip',
          text: 'This is sampling: a very short method only shows up if it is called often; the overhead is a few percent. For .NET Framework, capture a profile with PerfView and open it converted to speedscope ([Formats and columns](#formats)).',
        },
      ],
    },
    'entity-framework': {
      title: 'Entity Framework (SQL queries)',
      summary:
        'Every EF Core or EF6 query in Loggy, without changing the application: SQL, parameters, duration, rows, error.',
      keywords:
        'entity framework ef core ef6 sql query interceptor dbcontext eflogger parameters slow startup hook dotnet_startup_hooks web.config iis launchsettings deployment dll',
      blocks: [
        {
          type: 'p',
          text: 'Every EF Core or EF6 query reaches Loggy: SQL text, parameters (sensitive values masked), duration, rows read or changed, error, DbContext, origin (LINQ, `SaveChanges`) and the `traceId` of the current request. The simplest way needs no change to the application: Loggy runs the commands for you.',
        },
        { type: 'action', label: 'Connect a .NET application', tab: 'launch' },
        { type: 'h', text: 'No code: Loggy launches the application (.NET 6 and later)' },
        {
          type: 'steps',
          items: [
            '**.NET application** (welcome screen, Sources panel or received streams) → **Launch**.',
            'Pick the project (`.csproj` or its folder), the DLL or the executable, then **Launch with Loggy**: HTTP reception turns on if needed.',
            'The `sql-<application>` stream (and `console-<application>`, the console output) opens with the first events; **Stop** stops the application.',
          ],
        },
        {
          type: 'p',
          text: 'Loggy starts the application with a .NET **startup hook** (`DOTNET_STARTUP_HOOKS`), shipped with it: it listens to EF Core events (all versions) and installs the EF6 interceptor, without changing the code or the project. **CPU profile** adds the application’s flame graph ([.NET profiler](#profiler)).',
        },
        {
          type: 'code',
          title: 'The same commands, from the command line',
          code: 'loggy-dotnet run src/Acme.Api --console\nloggy-dotnet run bin/Release/net8.0/Acme.Api.dll --profile -- --urls http://localhost:5000',
        },
        { type: 'h', text: 'Application launched elsewhere (Visual Studio, IIS, service)' },
        {
          type: 'p',
          text: '**Visual Studio, IIS, service** tab of the assistant: the environment variables to set, in PowerShell, cmd, bash or as a `launchSettings.json` excerpt (Visual Studio launch profile), then restart the application.',
        },
        {
          type: 'code',
          title: 'loggy-dotnet env --shell powershell',
          code: '$env:DOTNET_STARTUP_HOOKS = "C:\\Program Files\\Loggy\\dotnet\\hook\\Loggy.StartupHook.dll"\n$env:LOGGY_URL = "{http}"',
        },
        { type: 'h', text: '.NET Framework (EF6, 4.6.2 and later)' },
        { type: 'action', label: 'Install in a site or application', tab: 'ef6' },
        {
          type: 'p',
          text: 'Pick the site folder (with its `web.config`) or the application folder (`.exe`). Loggy copies `Loggy.EntityFramework6.dll` and `Loggy.Sql.dll` — no other dependency, no binding redirect — into its `bin` folder, and declares the interceptor in the `.config`, after a backup (`.loggy.bak`). **Simulate** shows the changes without modifying anything; **Remove** undoes them.',
        },
        {
          type: 'code',
          title: 'web.config, entityFramework section (written by Loggy)',
          code: '<interceptors>\n  <interceptor type="Loggy.EntityFramework6.LoggyEf6Interceptor, Loggy.EntityFramework6">\n    <parameters><parameter value="{http}" /></parameters>\n  </interceptor>\n</interceptors>',
        },
        { type: 'h', text: 'In code (libraries)' },
        {
          type: 'p',
          text: 'To keep the sending in code, reference **Loggy.EntityFrameworkCore** or **Loggy.EntityFramework6** (`dotnet/` folder of the project).',
        },
        {
          type: 'code',
          title: 'EF Core (.NET 8 and later) — Program.cs',
          code: 'builder.Services.AddDbContext<OrdersContext>(o => o\n    .UseSqlServer(connectionString)\n    .AddLoggy(new Uri("{http}")));',
        },
        {
          type: 'code',
          title: 'EF6 — Global.asax.cs or Main',
          code: 'LoggyEntityFramework6.Install(new LoggySqlOptions\n{\n    LoggyUrl = new Uri("{http}"),\n    SlowQueryThreshold = TimeSpan.FromMilliseconds(300),\n});',
        },
        {
          type: 'list',
          items: [
            '`FilePath`: also (or only) writes to a JSON lines file, to open in Loggy.',
            '`SensitiveParameters`: names of masked parameters (`password`, `token`, `key`… by default); `IncludeParameterValues = false` masks them all.',
            '`SlowQueryThreshold`: beyond it (500 ms by default), the query arrives as a warning; the “Slow spans and SQL queries” rule colors its duration.',
            '`Filter`: ignores queries (health checks, migrations…).',
            'Without code (startup hook, `.config` interceptor): variables `LOGGY_URL`, `LOGGY_TOKEN`, `LOGGY_SOURCE`, `LOGGY_FILE`, `LOGGY_SLOW_MS`, `LOGGY_SQL_VALUES=false`.',
          ],
        },
        {
          type: 'tip',
          text: 'In the Detail panel, the query is formatted and colored. With the same `traceId` as the logs and OpenTelemetry spans, “Show trace” and “Same identifier” link each query to the HTTP request that issued it.',
        },
      ],
    },
    nlog: {
      title: 'NLog',
      summary: 'Default-layout or JSON file, and UDP sending to Loggy.',
      keywords: 'nlog jsonlayout network udp log4jxmlevent nlog.config',
      blocks: [
        {
          type: 'p',
          text: 'NLog’s default layout is recognized (“NLog (default layout)”): `${longdate}|${level:uppercase=true}|${logger}|${message}`.',
        },
        { type: 'h', text: 'JSON file, with the TraceId' },
        {
          type: 'code',
          title: 'nlog.config — NLog.DiagnosticSource package for ${activity}',
          code: `<target xsi:type="File" name="json" fileName="logs/app.json">
  <layout xsi:type="JsonLayout" includeEventProperties="true">
    <attribute name="time" layout="\${longdate}" />
    <attribute name="level" layout="\${level:upperCase=true}" />
    <attribute name="logger" layout="\${logger}" />
    <attribute name="message" layout="\${message}" />
    <attribute name="exception" layout="\${exception:format=tostring}" />
    <attribute name="traceId" layout="\${activity:property=TraceId}" />
  </layout>
</target>`,
        },
        { type: 'h', text: 'Sending directly to Loggy (UDP)' },
        {
          type: 'code',
          title: 'nlog.config — NLog 6: NLog.Targets.Network package',
          code: `<target xsi:type="Network" name="loggy" address="udp://127.0.0.1:{udpPort}"
        layout="\${log4jxmlevent:includeEventProperties=true}" />`,
        },
        {
          type: 'p',
          text: 'Each application becomes a stream (application name), with its properties as columns.',
        },
      ],
    },
    log4net: {
      title: 'log4net',
      summary: 'Text or XML file, and UDP sending to Loggy (UdpAppender).',
      keywords: 'log4net udpappender xmllayoutschemalog4j patternlayout rollingfileappender',
      blocks: [
        {
          type: 'p',
          text: 'log4net’s usual pattern is recognized (“log4net / logback”): `%date [%thread] %-5level %logger [%property{NDC}] - %message%newline`.',
        },
        { type: 'h', text: 'Sending directly to Loggy (UDP)' },
        {
          type: 'code',
          title: 'log4net.config',
          code: `<appender name="Loggy" type="log4net.Appender.UdpAppender">
  <remoteAddress value="127.0.0.1" />
  <remotePort value="{udpPort}" />
  <layout type="log4net.Layout.XmlLayoutSchemaLog4j" />
</appender>
<root>
  <level value="INFO" />
  <appender-ref ref="Loggy" />
</root>`,
        },
        {
          type: 'p',
          text: 'The same XML layout in a `RollingFileAppender` gives a file read as “log4j / log4net XML”, properties included (`log4net:HostName`, context…).',
        },
        {
          type: 'tip',
          text: 'To link these logs to traces: `ThreadContext.Properties["traceId"] = Activity.Current?.TraceId.ToString();` at the start of each request (middleware or filter).',
        },
      ],
    },
    java: {
      title: 'Java (Logback, Log4j 2, Spring Boot)',
      summary: 'Usual text formats, JSON (logstash-logback-encoder) and OpenTelemetry.',
      keywords: 'java logback log4j2 spring boot logstash json slf4j',
      blocks: [
        {
          type: 'list',
          items: [
            '**Spring Boot**: its default format is recognized as is.',
            '**Logback / Log4j 2**: the `%d{yyyy-MM-dd HH:mm:ss.SSS} %-5level [%thread] %logger - %msg%n` pattern is recognized by the “Generic” format.',
          ],
        },
        { type: 'h', text: 'JSON with logstash-logback-encoder' },
        {
          type: 'code',
          title: 'logback.xml',
          code: `<appender name="JSON" class="ch.qos.logback.core.rolling.RollingFileAppender">
  <file>logs/app.json</file>
  <encoder class="net.logstash.logback.encoder.LogstashEncoder" />
  <rollingPolicy class="ch.qos.logback.core.rolling.TimeBasedRollingPolicy">
    <fileNamePattern>logs/app.%d{yyyy-MM-dd}.json</fileNamePattern>
  </rollingPolicy>
</appender>`,
        },
        {
          type: 'tip',
          text: 'Traces: the OpenTelemetry Java agent (`-javaagent:opentelemetry-javaagent.jar`) with `OTEL_EXPORTER_OTLP_ENDPOINT={otlp}` and `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`.',
        },
      ],
    },
    'node-python': {
      title: 'Node.js and Python',
      summary: 'pino, bunyan, winston; Python’s logging module.',
      keywords: 'node nodejs pino bunyan winston python logging json syslog',
      blocks: [
        { type: 'h', text: 'Node.js' },
        {
          type: 'p',
          text: 'pino and bunyan write one JSON line per event, recognized as is (numeric levels 10 to 60 included). With winston, use `format.json()` and `format.timestamp()`.',
        },
        {
          type: 'code',
          code: `const logger = require('pino')(require('pino').destination('logs/app.log'));
logger.info({ orderId: 42 }, 'Order created');`,
        },
        { type: 'h', text: 'Python' },
        {
          type: 'p',
          text: 'The `%(asctime)s - %(name)s - %(levelname)s - %(message)s` format and the `basicConfig()` one (`LEVEL:logger:message`) are recognized. To send directly, `SysLogHandler` targets Loggy’s syslog reception:',
        },
        {
          type: 'code',
          code: `import logging, logging.handlers
handler = logging.handlers.SysLogHandler(address=("{host}", {syslogPort}))
logging.getLogger().addHandler(handler)`,
        },
      ],
    },
    syslog: {
      title: 'Syslog (Linux, network)',
      summary: 'rsyslog, syslog-ng and network devices send their messages to Loggy.',
      keywords: 'syslog rsyslog syslog-ng rfc5424 rfc3164 udp tcp 514 device router firewall',
      blocks: [
        {
          type: 'p',
          text: 'Loggy receives syslog over UDP and TCP on the same port ({syslogPort}), RFC 5424 and RFC 3164: one stream per sender. `/var/log/syslog` and `/var/log/messages` files are read directly too.',
        },
        {
          type: 'code',
          title: '/etc/rsyslog.d/loggy.conf — @@ for TCP, @ for UDP',
          code: `*.* @@{host}:{syslogPort};RSYSLOG_SyslogProtocol23Format`,
        },
        {
          type: 'code',
          title: 'syslog-ng',
          code: `destination d_loggy { network("{host}" port({syslogPort}) transport("tcp") flags(syslog-protocol)); };
log { source(s_src); destination(d_loggy); };`,
        },
        {
          type: 'code',
          title: 'Test from Linux',
          code: `logger -n {host} -P {syslogPort} -T --rfc5424 "Hello Loggy"`,
        },
        {
          type: 'tip',
          text: 'Port 514 requires administrator rights on Linux and macOS: pick a port above 1024 on your machine, or publish 514 to 5514 with Docker. Syslog has no authentication: keep it to a trusted network.',
        },
      ],
    },
    journald: {
      title: 'journald (systemd)',
      summary: 'Export a service’s journal with journalctl and open it in Loggy.',
      keywords: 'journald journalctl systemd json export short-iso service unit',
      blocks: [
        {
          type: 'p',
          text: '`journalctl`’s `json`, `json-pretty`, `json-seq`, `export` and `short-iso` outputs are recognized: level, program, systemd unit and PID as columns.',
        },
        {
          type: 'code',
          title: 'Export a service’s journal',
          code: `journalctl -u my-service --since "1 hour ago" -o json --all > my-service.json`,
        },
        {
          type: 'code',
          title: 'Follow live (the file is read as it grows)',
          code: `journalctl -u my-service -f -o json --all > /tmp/my-service.json`,
        },
        {
          type: 'tip',
          text: '`--all` keeps fields over 4 KB (stack traces). For continuous network sending, let journald forward to rsyslog (`ForwardToSyslog=yes`), then see [Syslog](#syslog).',
        },
      ],
    },
    containers: {
      title: 'Docker and Kubernetes',
      summary: 'Read container log files, JSON content included.',
      keywords: 'docker kubernetes k8s container pod containerd cri json-file',
      blocks: [
        {
          type: 'p',
          text: 'Files written by Docker (`json-file`) and Kubernetes (containerd, CRI-O) are recognized. The application’s line is decoded when it is JSON or logfmt, and split lines are joined back.',
        },
        {
          type: 'table',
          head: ['Platform', 'Files'],
          rows: [
            ['Docker', '`/var/lib/docker/containers/<id>/<id>-json.log`'],
            ['Kubernetes', '`/var/log/pods/<namespace>_<pod>_<uid>/<container>/0.log`'],
          ],
        },
        {
          type: 'p',
          text: 'Follow the folder (pattern `*.log`, recursive) so new containers are added on their own. On a server, run `loggy-server` with `--root /var/lib/docker/containers` or `--root /var/log/pods`.',
        },
        {
          type: 'tip',
          text: 'In the container, write your logs as JSON to standard output (Serilog CLEF, `AddJsonConsole`, pino…): each property becomes a column.',
        },
      ],
    },
    windows: {
      title: 'IIS, SQL Server and Windows',
      summary: 'Where to find IIS, HTTPERR, firewall, SQL Server and CBS logs.',
      keywords: 'iis w3c httperr firewall sql server errorlog cbs dism windows',
      blocks: [
        {
          type: 'table',
          head: ['Source', 'Default location'],
          rows: [
            ['IIS (W3C)', '`%SystemDrive%\\inetpub\\logs\\LogFiles\\W3SVC<n>\\u_ex*.log`'],
            ['HTTP.sys (HTTPERR)', '`%SystemRoot%\\System32\\LogFiles\\HTTPERR`'],
            ['Windows Firewall', '`%SystemRoot%\\System32\\LogFiles\\Firewall\\pfirewall.log`'],
            ['SQL Server', '`…\\MSSQL<version>.<instance>\\MSSQL\\Log\\ERRORLOG`'],
            ['CBS / DISM', '`%windir%\\Logs\\CBS\\CBS.log`, `%windir%\\Logs\\DISM\\dism.log`'],
          ],
        },
        {
          type: 'list',
          items: [
            'W3C fields are read from the `#Fields:` header: add the ones you need in IIS (time taken, bytes, custom headers).',
            'SQL Server’s ERRORLOG is UTF-16: it is transcoded when read. Errors of severity 11 and above are at ERROR level.',
            'Firewall logging is off by default: Windows Defender Firewall → Properties → Logging.',
          ],
        },
        {
          type: 'tip',
          text: 'To follow a Windows server without logging into it, install `loggy-server` there with `--root` on the log folders, then open its web interface.',
        },
      ],
    },
  },
};
