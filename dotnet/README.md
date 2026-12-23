# Loginu .NET companions

.NET tools and libraries that send Loginu what log files do not say.

| Project                                                            | Role                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| [`src/Loginu.Profiler`](src/Loginu.Profiler)                       | `loginu-dotnet`: live profiler (EventPipe), `run`, `env`, `ef6`, `sql`    |
| [`src/Loginu.StartupHook`](src/Loginu.StartupHook)                 | Startup hook: EF Core and EF6 queries of an application, without its code |
| [`src/Loginu.EntityFrameworkCore`](src/Loginu.EntityFrameworkCore) | EF Core SQL queries sent to Loginu (interceptor)                          |
| [`src/Loginu.EntityFramework6`](src/Loginu.EntityFramework6)       | EF6 SQL queries (.NET Framework 4.6.2 and later, and .NET)                |
| [`src/Loginu.Sql`](src/Loginu.Sql)                                 | Shared core (no dependencies): SQL event, masking, sending                |

The companion ships with the desktop application (`dotnet/` resources): the machine only needs
the .NET 10 runtime or later, and Loginu runs its commands itself (**.NET application** wizard,
profiler). For development: .NET 10 SDK. Checks:

```bash
dotnet test dotnet/Loginu.sln
```

## `loginu-dotnet`: live CPU profiler

Attaches to a .NET Core 3+ process through its diagnostic port (same user, no administrator
rights), turns on sampling (`Microsoft-DotNETCore-SampleProfiler`: the stack of each thread
about every millisecond) and sends the stacks to Loginu's HTTP reception
(`POST /ingest/{source}`), where the **Profile** panel shows their flame graph.

```bash
dotnet pack dotnet/src/Loginu.Profiler -c Release
dotnet tool install --global loginu-dotnet --add-source dotnet/nupkg

loginu-dotnet ps                                   # the user's .NET processes
loginu-dotnet profile --pid 1234                   # to Loginu (http://localhost:5341)
loginu-dotnet profile --pid 1234 --loginu http://srv-logs:5341 --token …
loginu-dotnet profile --pid 1234 --output profil.jsonl --duration 30
```

In the desktop application: **Profile** panel (or "Received streams") → **Profile .NET**, with
HTTP reception on; the companion's path can be set if it is not in the `PATH`.

**How it works.** The EventPipe stream is recorded in windows (`--window`, 2 s): each one ends
with the runtime "rundown", which describes the compiled methods, and TraceEvent derives the
name of each frame from it. The next window starts right away, while the previous one is read,
aggregated per 100 ms, thread and stack, then sent: one JSON line per stack, with `frames`
(folded stack `root;…;leaf`), `samples`, `weight` (ms), `thread`, `process` and `pid`. A failed
send is retried with the next window.

**Limitations.**

- It is sampling: a very short method only shows up if it is called often.
- The overhead is a few percent, plus the rundown at each window (a longer window reduces it).
- Waiting threads (locks, I/O, idle pool) are ignored by default: `--waits` keeps them, to see
  the time of a request rather than CPU time.
- .NET Framework has no EventPipe: it would take ETW (like PerfView), with elevated rights. In
  the meantime, a PerfView profile converted to speedscope opens in Loginu.

## Entity Framework: SQL queries in Loginu

A modern successor to [EFlogger](https://github.com/Diaver/EFlogger): each command becomes an
event — SQL text, parameters, duration, rows read or changed, error, DbContext, origin (LINQ
query, `SaveChanges`…) and current activity (`traceId`, `spanId`) — sent to Loginu in the
background. Three ways to plug it in, from the simplest to the most explicit.

### 1. No code: `loginu-dotnet run` (.NET 6 and later)

```bash
loginu-dotnet run src/Acme.Api                      # project (dotnet run): queries → sql-Acme.Api
loginu-dotnet run bin/Release/net8.0/Acme.Api.dll --console --profile -- --urls http://localhost:5000
```

The application starts with Loginu's startup hook (`DOTNET_STARTUP_HOOKS`): it listens to EF
Core's DiagnosticListener (all versions, without referencing EF Core) and installs the EF6
interceptor when EF6 loads. `--console` also sends the console output
(`console-<application>`, multi-line messages of the ASP.NET Core console grouped, level from
`info:`/`warn:`/`fail:`); `--profile` the CPU profile. Stopping loginu-dotnet stops the
application. In the desktop application: **.NET application** → **Launch**.

### 2. Application started elsewhere: `loginu-dotnet env`

```bash
loginu-dotnet env --shell powershell        # or cmd, bash, json, launchSettings
```

The variables to set (Visual Studio, IIS, Windows service, container): `DOTNET_STARTUP_HOOKS`
(path of the shipped hook) and `LOGINU_URL`; `launchSettings` gives the
`"environmentVariables"` snippet of a Visual Studio launch profile.

### 3. .NET Framework (EF6): `loginu-dotnet ef6 install`

```bash
loginu-dotnet ef6 install C:\inetpub\Acme.Legacy --dry-run   # shows the changes
loginu-dotnet ef6 install C:\inetpub\Acme.Legacy             # site (web.config, bin\)
loginu-dotnet ef6 install C:\Apps\Acme.Desktop.exe            # application (Acme.Desktop.exe.config)
loginu-dotnet ef6 uninstall C:\inetpub\Acme.Legacy
```

Copies `Loginu.EntityFramework6.dll` and `Loginu.Sql.dll` — with no other dependency, hence no
binding redirect — into the assemblies folder, and declares the interceptor in the `.config`
(an `entityFramework` section is added if EF6 is configured in code), after a `.loginu.bak`
backup. `uninstall` removes the interceptor and only the copied files.

```xml
<entityFramework>
  <interceptors>
    <interceptor type="Loginu.EntityFramework6.LoginuEf6Interceptor, Loginu.EntityFramework6">
      <parameters><parameter value="http://localhost:5341" /></parameters>
    </interceptor>
  </interceptors>
</entityFramework>
```

### 4. In code

```csharp
// EF Core (.NET 8 and later)
builder.Services.AddDbContext<CommandesContext>(o => o
    .UseSqlServer(connectionString)
    .AddLoginu(new Uri("http://localhost:5341")));

// EF6 (.NET Framework 4.6.2 and later), once at startup
LoginuEntityFramework6.Install(new LoginuSqlOptions { LoginuUrl = new Uri("http://localhost:5341") });
```

Options (`LoginuSqlOptions`, or environment variables for the no-code setups: `LOGINU_URL`,
`LOGINU_TOKEN`, `LOGINU_SOURCE`, `LOGINU_FILE`, `LOGINU_SLOW_MS`, `LOGINU_SQL_VALUES=false`;
the `LOGGY_*` names of versions ≤ 0.2 are still read):

| Option                                          | Role                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `LoginuUrl`, `Token`, `Source`                  | Loginu's HTTP reception (desktop or `loginu-server`), token, stream name (`sql-<program>`) |
| `FilePath`                                      | JSON lines file, in addition to or instead of HTTP                                         |
| `SlowQueryThreshold`                            | Above it (500 ms), the query is a warning                                                  |
| `IncludeParameterValues`, `SensitiveParameters` | Parameter values; masked names (`password`, `token`, `key`…)                               |
| `QueueCapacity`, `FlushInterval`                | Bounded send queue (oldest dropped if Loginu is unreachable), sent every second            |
| `Filter`                                        | Ignores queries                                                                            |

Each query is a JSON line with fields Loginu already knows: `duration` (bar and "slow" rule),
`operation` = `db`, `type` = `sql`, `rows`, `context`, `commandSource`, `parameters`
(`parameters:@name` columns), `traceId` / `spanId` (correlation with the trace and the logs).
In the Details panel, the query is formatted and highlighted. Example:
[`samples/efcore-sql.log`](../samples/efcore-sql.log).

**EF Core**: a read is sent when its reader is closed, with the number of rows read and the
total duration (execution and reading). **EF6** does not report this closing: the duration
stops at the start of the result, without the number of rows read.

## `loginu-dotnet sql`: running a query from the logs

Used by Loginu's Details panel (**Run…**): the request comes in as JSON on standard input (never
on the command line, password included), and the result comes out as JSON. 100% managed
drivers: `Microsoft.Data.SqlClient` (SQL Server), `Npgsql` (PostgreSQL),
`Oracle.ManagedDataAccess.Core` (Oracle), with no client to install.

```json
{
  "provider": "postgres",
  "connectionString": "Host=localhost;Database=shop;Username=app",
  "password": "…",
  "sql": "SELECT * FROM orders WHERE id = @id",
  "parameters": [{ "name": "@id", "value": "5" }],
  "maxRows": 500,
  "timeout": 30,
  "rollback": true
}
```

Response: `results` (columns, rows, `truncated`), `recordsAffected`, `durationMs`,
`rolledBack`, `messages` (PRINT, NOTICE), or `error`. `"test": true` only opens the connection
(`serverVersion`, `database`). `"explain": "plan"` returns the estimated plan, and
`"explain": "analyze"` the actual plan (the query is executed), as a tree common to the three
databases (`plan.nodes`: operation, object, conditions, estimated and actual rows, cumulative
cost and time, warnings) along with the original plan (`plan.raw`: PostgreSQL JSON, SQL Server
XML, `DBMS_XPLAN` text for Oracle). The values come from a log, so they are text: PostgreSQL
infers their type from the query, SQL Server converts them according to the compared column,
Oracle receives ISO dates as dates; `NULL` gives a null value. `rollback` (the default) runs
inside a transaction that is rolled back.

SQL Server connections over the network use TCP only: for a server reachable through Named
Pipes, write `np:` before its name in the connection string (`Server=np:srv-sql`).
