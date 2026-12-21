# OpenTelemetry traces and logs

Loginu receives the traces and logs sent by standard **OTLP/HTTP** exporters, as protobuf (the
.NET default) or JSON, compressed (gzip) or not. No Loginu-specific package is needed in the
application: just point the exporter at Loginu.

| Where               | Exporter address                                             |
| ------------------- | ------------------------------------------------------------ |
| Desktop application | `http://<machine>:4318` (Settings → Network → OpenTelemetry) |
| Loginu server       | `https://<server>` (main port, with the token)               |
| Both, HTTP port     | `http://<machine>:5341` (same routes as the OTLP port)       |

Routes: `POST /v1/traces` and `POST /v1/logs`.

## What you see

One stream per service (`otel-<service.name>`), opened in a view like a file and mergeable
with local log files:

- **one span per line** (incoming request, HTTP call, SQL query, business span): start,
  duration in milliseconds (`duration`), `kind` (`server`, `client`, `internal`…),
  `operation` (`http`, `db`, `rpc`, `messaging`), `status`, `traceId`, `spanId`,
  `parentSpanId`, attributes (`http.route`, `http.response.status_code`, `db.statement`…) and
  recorded exception. The message is the SQL query of a database span, `METHOD URL` of an
  outgoing HTTP call, otherwise the span name (`GET api/orders/{id}`);
- **one log per line**: level, category (`logger`), message (the `ILogger` template is
  rendered with its parameters), exception, `traceId` and `spanId` of the current request.

In the grid:

- **Order:** the events of an OpenTelemetry stream are sorted by start time, even when alone
  in the view. A span is exported when it ends, after its children: the request gets its place
  back before its SQL queries.
- **Columns:** `kind`, `duration` and `http.response.status_code` are shown right away,
  before the message; the others (`service`, `status`, `http.route`…) from the column menu.
  The duration is shown in the suitable unit (0.42 ms, 182 ms, 1.24 s) with a bar on a
  logarithmic scale, orange from 500 ms and red from 2 s.
- **Level:** a span in error, or an HTTP 5xx response, is at ERROR level; a 4xx response at
  WARN level. Chips, filters, statistics and rules therefore apply.
- **Filters:** `duration > 500` (“is greater than” filter on the column), `operation = db`,
  `http.route = api/orders/{id}`… and grouping by `http.route` to compare endpoints.
- **Built-in rules:** “Slow spans and SQL queries (> 500 ms)” and “HTTP errors (4xx, 5xx)”;
  the “SQL queries” rule also colors SQL spans. Rules now accept the “is greater than” and
  “is less than” comparisons.
- **Correlation:** `traceId` is a correlation column by default. “Follow this identifier”
  brings together the spans and logs of the same request, including those read from files
  (Serilog, NLog and log4net write the `TraceId` of the current activity).

## Trace panel: the waterfall of a request

Right-click a span or a log carrying a `traceId` → “Show the trace” (or the “Trace” button in
the details, next to “Same identifier”); the panel then follows the grid selection.

- **Waterfall:** spans nested according to `parentSpanId`, on a shared timeline aligned with
  the start of the request; color by type (HTTP, database, RPC, messaging, internal), spans in
  error striped in red, duration next to each bar.
- **Logs:** placed at their instant, as dots colored by level, on the row of their span (or of
  its closest displayed parent); logs without a known span (Serilog files carrying the same
  `TraceId`) on the “Logs” row.
- **Critical path:** the spans that determine the total duration are outlined (checkbox to
  show it or not).
- **Interactions:** collapse or expand a branch, hover a bar for the span details
  (attributes, full SQL query, exception), click to select the span or log in the grid,
  horizontal zoom (buttons or Ctrl + wheel), “Filter the grid” to keep only the trace there.

## Profile panel: where the time goes across all requests

The “Profile” panel (Panels button in the title bar, docked at the bottom of the window by
default) aggregates the spans of the filtered view: the period chosen on the timeline and the
filters apply. Each trace is walked from its roots (spans without a known parent: incoming
requests, jobs) to its leaves; the same path of names (`GET api/orders/{id}` →
`OrderService.Load` → `SELECT … FROM Orders`) accumulates duration, self time, calls,
p50 / p95 and errors.

- **Flame graph:** width = total time; click to zoom (ancestors stay above, a click goes back
  up), search that highlights the calls and gives their share of the total, colors by
  operation type or by service; small calls of the same parent are grouped under “…”.
- **Call tree:** the same paths as a table, sortable by total time, self time, number of
  calls or p95; the most expensive path is expanded.
- **Endpoints:** per root span, calls, mean, p50, p95, max and error rate; a click lists the
  slowest requests, opened in the Trace panel.

The same flame graph shows CPU profiles (sampled stacks, `frames` column): “Traces / CPU”
toggle when the view contains both.

## CPU profiles: where the processor time goes

Traces say how long a request takes; a CPU profile says **in which methods** the processor
spends that time, without instrumenting the code. Loginu opens already captured profiles like
log files (“CPU profile” format, detected on opening):

| Format                          | Produced by                                               |
| ------------------------------- | --------------------------------------------------------- |
| speedscope (`.speedscope.json`) | `dotnet-trace convert --format speedscope`, py-spy, rbspy |
| Chrome trace (`traceEvents`)    | Chrome DevTools, Perfetto, `chrome://tracing`             |
| V8 profile (`.cpuprofile`)      | `node --cpu-prof`, DevTools                               |

With .NET (no administrator rights needed: same user as the application):

```
dotnet tool install --global dotnet-trace
dotnet-trace collect -p <pid> --duration 00:00:30
dotnet-trace convert --format speedscope trace.nettrace
```

Each stack is aggregated per 100 ms window and per thread: one event per stack, with
`frames` (folded stack `root;…;leaf`), `samples`, `weight` (ms), `thread` and `offset` (ms
since the start). The grid lets you filter a thread or a period, and the Profile panel shows
its flame graph and call tree. A dated profile (absolute timestamps) is placed on the
timeline, next to the logs of the same period; most profiles (monotonic clock) are not.

## Live .NET profiler

Rather than a profile captured then converted, the `loginu-dotnet` companion profiles a .NET
application continuously: **Profile** panel → **Profile .NET** (HTTP reception enabled), or
`loginu-dotnet profile --pid …` from the command line, to the desktop application or a
`loginu-server`. Stacks arrive in a `profile-<process>-<pid>` stream, timestamped: the
timeline and its filters choose the period of the flame graph, next to the logs and traces of
the same period. See [dotnet/README.md](../dotnet/README.md).

## ASP.NET Core (.NET 6 and later)

Packages:

```
dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.SqlClient   # SQL queries (SqlClient, EF Core)
```

`Program.cs`:

```csharp
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("orders-api"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()        // endpoints: route, status, duration
        .AddHttpClientInstrumentation()        // outgoing HTTP calls
        .AddSqlClientInstrumentation()         // SQL queries and their duration
        .AddSource("Acme.Orders")              // business spans (ActivitySource)
        .AddOtlpExporter())
    .WithLogging(l => l.AddOtlpExporter());   // ILogger logs, linked to the request
```

Without `Endpoint` in the code, the exporter reads the standard environment variables:

```
OTEL_EXPORTER_OTLP_ENDPOINT=http://srv-logs:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Loginu server protected by a token:
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>
```

For an endpoint in the code, give the full address of each signal and the HTTP protocol (the
.NET default protocol is gRPC, which Loginu does not receive yet):

```csharp
.AddOtlpExporter(o =>
{
    o.Endpoint = new Uri("http://srv-logs:4318/v1/traces");
    o.Protocol = OtlpExportProtocol.HttpProtobuf;
})
```

Business spans, to measure a method:

```csharp
private static readonly ActivitySource Source = new("Acme.Orders");

using var activity = Source.StartActivity("ComputeDiscount");
activity?.SetTag("order.id", id);
```

## ASP.NET on .NET Framework (4.6.2 and later)

Packages `OpenTelemetry`, `OpenTelemetry.Exporter.OpenTelemetryProtocol`,
`OpenTelemetry.Instrumentation.AspNet` (`TelemetryHttpModule` module added to `web.config`)
and `OpenTelemetry.Instrumentation.SqlClient`. In `Global.asax.cs`:

```csharp
private TracerProvider tracerProvider;

protected void Application_Start()
{
    tracerProvider = Sdk.CreateTracerProviderBuilder()
        .ConfigureResource(r => r.AddService("orders-site"))
        .AddAspNetInstrumentation()
        .AddSqlClientInstrumentation()
        .AddOtlpExporter(o =>
        {
            o.Endpoint = new Uri("http://srv-logs:4318/v1/traces");
            o.Protocol = OtlpExportProtocol.HttpProtobuf;
        })
        .Build();
}

protected void Application_End() => tracerProvider?.Dispose();
```

The application's log4net, NLog or Serilog logs keep their usual path (file, UDP, Seq sink):
when they carry the `TraceId` of the current activity, correlation links them to the spans.

## Current limitations

- **Storage:** in memory and bounded, like the other received streams (“Memory per stream”
  setting). A long history would require on-disk storage.
- **Millisecond ordering:** within one batch (.NET exporters send in batches), a request
  always comes before its child spans. Across batches, a parent and a child started in the
  same millisecond keep their arrival order.
- **gRPC (port 4317):** not received yet; use `http/protobuf`.
- **Security:** on the desktop, reception has no access control (like HTTP and UDP):
  “Accept other machines” is for trusted networks only. The Loginu server requires its token.
