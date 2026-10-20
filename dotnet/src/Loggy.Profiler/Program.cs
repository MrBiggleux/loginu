using System.Globalization;
using System.Reflection;
using System.Text.Json;
using Loggy.Profiler;
using Microsoft.Diagnostics.NETCore.Client;

// loggy-dotnet : compagnon de Loggy pour profiler en direct une application .NET.
//
//   loggy-dotnet ps [--json]
//   loggy-dotnet profile --pid 1234 [--loggy http://localhost:5341] [--token …]
//                        [--source nom] [--window 2] [--duration 60] [--waits]
//                        [--output profil.jsonl]

return await Cli.RunAsync(args, Console.Out, Console.Error).ConfigureAwait(false);

internal static class Cli
{
    private const string Usage = """
        loggy-dotnet : profileur CPU en direct pour Loggy (EventPipe, .NET Core 3 et plus).

        Commandes :
          ps [--json]               Liste les processus .NET de l'utilisateur courant.
          profile --pid <pid>       Échantillonne les piles d'appels du processus et les
                                    envoie à Loggy, jusqu'à Ctrl+C.

        Options de profile :
          --loggy <url>             Réception HTTP de Loggy (défaut : http://localhost:5341).
          --token <jeton>           Jeton d'un loggy-server protégé.
          --source <nom>            Nom du flux (défaut : profile-<processus>-<pid>).
          --window <secondes>       Fenêtre d'envoi (défaut : 2).
          --duration <secondes>     Durée totale (défaut : jusqu'à l'arrêt).
          --waits                   Garde les threads en attente (verrous, E/S, pool inoccupé).
          --output <fichier>        Écrit les piles dans un fichier JSON lignes au lieu de
                                    les envoyer.
        """;

    public static async Task<int> RunAsync(string[] args, TextWriter output, TextWriter error)
    {
        if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
        {
            await output.WriteLineAsync(Usage).ConfigureAwait(false);
            return args.Length == 0 ? 1 : 0;
        }
        if (args[0] is "--version")
        {
            var version = typeof(Cli).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
            await output.WriteLineAsync(version ?? "?").ConfigureAwait(false);
            return 0;
        }
        try
        {
            var options = Options.Parse(args.Skip(1));
            return args[0] switch
            {
                "ps" => await ListAsync(options, output).ConfigureAwait(false),
                "profile" => await ProfileAsync(options, output, error).ConfigureAwait(false),
                _ => throw new ArgumentException($"Commande inconnue : {args[0]}"),
            };
        }
        catch (ArgumentException e)
        {
            await error.WriteLineAsync(e.Message).ConfigureAwait(false);
            await error.WriteLineAsync("loggy-dotnet --help pour l'aide.").ConfigureAwait(false);
            return 2;
        }
    }

    private static async Task<int> ListAsync(Options options, TextWriter output)
    {
        var processes = ProcessList.List();
        if (options.Flag("json"))
        {
            await output.WriteLineAsync(JsonSerializer.Serialize(processes, ProcessJson.Default.ListDotnetProcess)).ConfigureAwait(false);
            return 0;
        }
        foreach (var p in processes)
        {
            await output.WriteLineAsync($"{p.Pid,8}  {p.Name,-30}  {p.CommandLine}").ConfigureAwait(false);
        }
        return 0;
    }

    private static async Task<int> ProfileAsync(Options options, TextWriter output, TextWriter error)
    {
        var pid = options.Int("pid") ?? throw new ArgumentException("--pid est obligatoire.");
        var name = ProcessList.NameOf(pid);
        if (name.Length == 0)
        {
            await error.WriteLineAsync($"Processus {pid} introuvable.").ConfigureAwait(false);
            return 1;
        }
        var source = options.Value("source") ?? $"profile-{name}-{pid}";
        await using ISink sink = options.Value("output") is { } file
            ? new FileSink(file)
            : new LoggySender(
                new Uri(EnsureSlash(options.Value("loggy") ?? "http://localhost:5341")),
                source,
                options.Value("token") ?? Environment.GetEnvironmentVariable("LOGGY_TOKEN"),
                error);
        var session = new ProfilerSession(
            new ProfilerOptions
            {
                Pid = pid,
                Window = TimeSpan.FromSeconds(options.Double("window") ?? 2),
                Duration = options.Double("duration") is { } d ? TimeSpan.FromSeconds(d) : null,
                IncludeWaits = options.Flag("waits"),
            },
            sink,
            error);

        using var stop = new CancellationTokenSource();
        // Ctrl+C (ou arrêt demandé par Loggy) : la fenêtre en cours se termine et part, puis
        // le profileur s'arrête.
        void OnCancel(object? sender, ConsoleCancelEventArgs e)
        {
            e.Cancel = true;
            stop.Cancel();
        }
        void OnExit(object? sender, EventArgs e) => stop.Cancel();
        Console.CancelKeyPress += OnCancel;
        AppDomain.CurrentDomain.ProcessExit += OnExit;
        await output.WriteLineAsync(sink is LoggySender sender
            ? $"Profilage de {name} ({pid}) → {sender.Endpoint} (Ctrl+C pour arrêter)"
            : $"Profilage de {name} ({pid}) → {options.Value("output")} (Ctrl+C pour arrêter)").ConfigureAwait(false);
        try
        {
            await session.RunAsync(stop.Token).ConfigureAwait(false);
        }
        catch (ServerNotAvailableException e)
        {
            await error.WriteLineAsync($"Impossible de s'attacher au processus {pid} : {e.Message}").ConfigureAwait(false);
            return 1;
        }
        finally
        {
            Console.CancelKeyPress -= OnCancel;
            AppDomain.CurrentDomain.ProcessExit -= OnExit;
        }
        await output.WriteLineAsync($"Terminé : {session.Samples.ToString(CultureInfo.InvariantCulture)} échantillons.").ConfigureAwait(false);
        return 0;
    }

    private static string EnsureSlash(string url) => url.EndsWith('/') ? url : url + "/";
}

/// <summary>Options `--nom valeur` et drapeaux `--nom`.</summary>
internal sealed class Options
{
    private static readonly HashSet<string> Flags = ["json", "waits"];
    private readonly Dictionary<string, string?> _values = new(StringComparer.Ordinal);

    public static Options Parse(IEnumerable<string> args)
    {
        var options = new Options();
        using var e = args.GetEnumerator();
        while (e.MoveNext())
        {
            var arg = e.Current;
            if (!arg.StartsWith("--", StringComparison.Ordinal))
            {
                throw new ArgumentException($"Argument inattendu : {arg}");
            }
            var name = arg[2..];
            if (Flags.Contains(name))
            {
                options._values[name] = null;
                continue;
            }
            if (!e.MoveNext())
            {
                throw new ArgumentException($"Valeur manquante pour {arg}");
            }
            options._values[name] = e.Current;
        }
        return options;
    }

    public bool Flag(string name) => _values.ContainsKey(name);

    public string? Value(string name) => _values.GetValueOrDefault(name);

    public int? Int(string name) => Value(name) is { } v
        ? int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i) ? i : throw new ArgumentException($"--{name} : nombre attendu")
        : null;

    public double? Double(string name) => Value(name) is { } v
        ? double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && d > 0 ? d : throw new ArgumentException($"--{name} : nombre positif attendu")
        : null;
}
