using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;

namespace Loginu.Profiler;

/// <summary>Fichiers livrés avec loginu-dotnet : startup hook et intercepteur EF6 (dossiers `hook/` et `ef6/`).</summary>
internal static class Companions
{
    public static string Folder { get; set; } = AppContext.BaseDirectory;

    public static string Hook => Path.Combine(Folder, "hook", "Loginu.StartupHook.dll");

    public static string Ef6 => Path.Combine(Folder, "ef6");

    public static string RequireHook() => File.Exists(Hook)
        ? Hook
        : throw new FileNotFoundException($"Startup hook introuvable ({Hook}) : réinstallez loginu-dotnet.");
}

/// <summary>Programme à lancer : une DLL (`dotnet x.dll`), un exécutable, ou un projet (`dotnet run`).</summary>
internal sealed record LaunchTarget(string FileName, IReadOnlyList<string> Arguments, string Name, bool IsProject)
{
    public static LaunchTarget Resolve(string target, IReadOnlyList<string> arguments)
    {
        var path = Path.GetFullPath(target);
        if (Directory.Exists(path))
        {
            var projects = Directory.GetFiles(path, "*.csproj");
            path = projects.Length == 1
                ? projects[0]
                : throw new ArgumentException(projects.Length == 0
                    ? $"Aucun projet .csproj dans {path} : indiquez le projet, la DLL ou l'exécutable."
                    : $"Plusieurs projets dans {path} : indiquez lequel.");
        }
        if (!File.Exists(path))
        {
            throw new ArgumentException($"Introuvable : {target}");
        }
        var name = Path.GetFileNameWithoutExtension(path);
        return Path.GetExtension(path).ToUpperInvariant() switch
        {
            ".CSPROJ" or ".FSPROJ" or ".VBPROJ" => new LaunchTarget("dotnet", ["run", "--project", path, "--", .. arguments], name, true),
            ".DLL" => new LaunchTarget("dotnet", [path, .. arguments], name, false),
            _ => new LaunchTarget(path, arguments, name, false),
        };
    }

    /// <summary>Ligne de commande affichée (guillemets autour des arguments avec espaces).</summary>
    public string Display => string.Join(' ', new[] { FileName }.Concat(Arguments).Select(a => a.Contains(' ', StringComparison.Ordinal) ? $"\"{a}\"" : a));
}

/// <summary>Variables d'environnement qui branchent une application .NET sur Loginu, sans modifier son code.</summary>
internal static class LoginuEnvironment
{
    /// <summary>Jeton d'un loginu-server : `LOGINU_TOKEN`, sinon `LOGGY_TOKEN` (versions ≤ 0.2).</summary>
    public static string? Token() =>
        Environment.GetEnvironmentVariable("LOGINU_TOKEN") is { Length: > 0 } token
            ? token
            : Environment.GetEnvironmentVariable("LOGGY_TOKEN");

    public static SortedDictionary<string, string> Variables(Options options, string name)
    {
        var existing = Environment.GetEnvironmentVariable("DOTNET_STARTUP_HOOKS");
        var hook = Companions.RequireHook();
        var variables = new SortedDictionary<string, string>(StringComparer.Ordinal)
        {
            ["DOTNET_STARTUP_HOOKS"] = string.IsNullOrEmpty(existing) || existing.Contains(hook, StringComparison.Ordinal)
                ? hook
                : existing + Path.PathSeparator + hook,
            ["LOGINU_URL"] = options.Value("loginu") ?? "http://localhost:5341",
            ["LOGINU_SOURCE"] = options.Value("source") ?? $"sql-{name}",
        };
        if ((options.Value("token") ?? Token()) is { Length: > 0 } token)
        {
            variables["LOGINU_TOKEN"] = token;
        }
        return variables;
    }

    /// <summary>Les variables dans la syntaxe d'un shell, ou en JSON (`launchSettings.json`, Loginu).</summary>
    public static string Format(SortedDictionary<string, string> variables, string shell) => shell switch
    {
        "powershell" or "pwsh" => string.Join(Environment.NewLine, variables.Select(v => $"$env:{v.Key} = \"{v.Value.Replace("\"", "`\"", StringComparison.Ordinal)}\"")),
        "cmd" => string.Join(Environment.NewLine, variables.Select(v => $"set {v.Key}={v.Value}")),
        "bash" or "sh" => string.Join(Environment.NewLine, variables.Select(v => $"export {v.Key}='{v.Value.Replace("'", "'\\''", StringComparison.Ordinal)}'")),
        "json" => JsonText.Object(variables, indented: false),
        "launchSettings" => "\"environmentVariables\": " + JsonText.Object(variables, indented: true),
        _ => string.Join(Environment.NewLine, variables.Select(v => $"{v.Key}={v.Value}")),
    };
}

/// <summary>
/// `loginu-dotnet run` : lance l'application avec le startup hook (requêtes SQL d'EF Core et
/// d'EF6 vers Loginu), et au besoin envoie sa sortie console et son profil CPU. L'arrêt de
/// loginu-dotnet (Ctrl+C, Loginu) arrête l'application.
/// </summary>
internal sealed class Launcher(LaunchTarget target, SortedDictionary<string, string> variables, TextWriter output, TextWriter error)
{
    /// <summary>Lancé par Loginu : l'application n'hérite pas de l'entrée standard, qui sert de signal d'arrêt.</summary>
    public bool Attached { get; init; }

    public async Task<int> RunAsync(ISink? console, Func<int, CancellationToken, Task>? profile, CancellationToken stop)
    {
        var start = new ProcessStartInfo(target.FileName)
        {
            UseShellExecute = false,
            RedirectStandardOutput = console is not null,
            RedirectStandardError = console is not null,
            RedirectStandardInput = Attached,
        };
        foreach (var argument in target.Arguments)
        {
            start.ArgumentList.Add(argument);
        }
        foreach (var (name, value) in variables)
        {
            start.Environment[name] = value;
        }
        using var process = Process.Start(start) ?? throw new InvalidOperationException($"Impossible de lancer {target.Display}");
        await error.WriteLineAsync($"[loginu] {target.Display} (processus {process.Id.ToString(CultureInfo.InvariantCulture)}) : requêtes SQL → {variables["LOGINU_SOURCE"]}").ConfigureAwait(false);

        using var forwarding = CancellationTokenSource.CreateLinkedTokenSource(stop);
        var tasks = new List<Task>();
        if (console is not null)
        {
            var forwarder = new ConsoleForwarder(console, output);
            tasks.Add(forwarder.PumpAsync(process.StandardOutput, "stdout"));
            tasks.Add(forwarder.PumpAsync(process.StandardError, "stderr"));
            tasks.Add(forwarder.FlushLoopAsync(forwarding.Token));
        }
        if (profile is not null)
        {
            tasks.Add(profile(process.Id, forwarding.Token));
        }

        try
        {
            await process.WaitForExitAsync(stop).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // Arrêt demandé : l'application lancée s'arrête avec loginu-dotnet.
            process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync(CancellationToken.None).ConfigureAwait(false);
        }
        await forwarding.CancelAsync().ConfigureAwait(false);
        try
        {
            await Task.WhenAll(tasks).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
        }
        await error.WriteLineAsync($"[loginu] {target.Name} terminé (code {process.ExitCode.ToString(CultureInfo.InvariantCulture)}).").ConfigureAwait(false);
        return process.ExitCode;
    }
}

/// <summary>
/// Sortie console de l'application envoyée à Loginu, un évènement JSON par message : les
/// lignes indentées (suite d'un message de la console ASP.NET Core, pile d'appels) sont
/// rattachées au message précédent ; `info:`, `warn:`, `fail:`… donnent le niveau.
/// </summary>
internal sealed class ConsoleForwarder(ISink sink, TextWriter echo)
{
    private static readonly Dictionary<string, string> Levels = new(StringComparer.Ordinal)
    {
        ["trce"] = "TRACE",
        ["dbug"] = "DEBUG",
        ["info"] = "INFO",
        ["warn"] = "WARN",
        ["fail"] = "ERROR",
        ["crit"] = "FATAL",
    };

    private readonly object _lock = new();
    private readonly List<string> _ready = [];
    private Entry? _current;

    private sealed class Entry(string stream, string level, string? logger, string text)
    {
        public DateTimeOffset Time { get; } = DateTimeOffset.UtcNow;
        public string Stream { get; } = stream;
        public string Level { get; } = level;
        public string? Logger { get; } = logger;
        public StringBuilder Message { get; } = new(text);
    }

    public async Task PumpAsync(StreamReader reader, string stream)
    {
        while (await reader.ReadLineAsync().ConfigureAwait(false) is { } line)
        {
            await echo.WriteLineAsync(line).ConfigureAwait(false);
            Add(line, stream);
        }
    }

    internal void Add(string line, string stream)
    {
        lock (_lock)
        {
            var continuation = line.Length > 0 && char.IsWhiteSpace(line[0]) && _current is not null && _current.Stream == stream;
            if (continuation)
            {
                _current!.Message.Append('\n').Append(line.Trim());
                return;
            }
            Close();
            // Console ASP.NET Core : `info: Catégorie[id]`, le message suit sur les lignes indentées.
            var colon = line.IndexOf(':', StringComparison.Ordinal);
            if (colon == 4 && Levels.TryGetValue(line[..4], out var level))
            {
                var rest = line[(colon + 1)..].Trim();
                _current = new Entry(stream, level, rest, "");
                return;
            }
            if (line.Trim().Length > 0)
            {
                _current = new Entry(stream, stream == "stderr" ? "ERROR" : "INFO", null, line);
            }
        }
    }

    /// <summary>Messages terminés (le dernier reste ouvert pour ses lignes de suite), en JSON.</summary>
    internal List<string> Take(bool all)
    {
        lock (_lock)
        {
            if (all)
            {
                Close();
            }
            var lines = _ready.ToList();
            _ready.Clear();
            return lines;
        }
    }

    public async Task FlushLoopAsync(CancellationToken stop)
    {
        try
        {
            while (!stop.IsCancellationRequested)
            {
                await Task.Delay(500, stop).ConfigureAwait(false);
                // Un message sans suite depuis une demi-seconde est complet.
                await Send(Take(all: true)).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException)
        {
        }
        await Send(Take(all: true)).ConfigureAwait(false);
    }

    private async Task Send(List<string> lines)
    {
        if (lines.Count > 0)
        {
            await sink.SendAsync(lines, CancellationToken.None).ConfigureAwait(false);
        }
    }

    private void Close()
    {
        if (_current is null)
        {
            return;
        }
        var e = _current;
        _current = null;
        var message = e.Message.ToString().Trim();
        if (message.Length == 0)
        {
            return;
        }
        var json = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["timestamp"] = e.Time.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture),
            ["level"] = e.Level,
            ["message"] = message,
            ["stream"] = e.Stream,
        };
        if (e.Logger is not null)
        {
            json["logger"] = e.Logger;
        }
        _ready.Add(JsonText.Object(json, indented: false));
    }
}

/// <summary>Objet JSON de chaînes (sans sérialiseur par réflexion : l'outil peut être compilé en AOT).</summary>
internal static class JsonText
{
    public static string Object(IEnumerable<KeyValuePair<string, string>> pairs, bool indented)
    {
        using var buffer = new MemoryStream();
        using (var json = new Utf8JsonWriter(buffer, new JsonWriterOptions { Indented = indented, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            json.WriteStartObject();
            foreach (var (name, value) in pairs)
            {
                json.WriteString(name, value);
            }
            json.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.ToArray());
    }
}
