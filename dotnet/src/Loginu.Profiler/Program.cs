using System.Globalization;
using System.Reflection;
using System.Text.Json;
using Loginu.Profiler;
using Microsoft.Diagnostics.NETCore.Client;

// loginu-dotnet : compagnon .NET de Loginu (profileur en direct, requêtes SQL d'EF).
//
//   loginu-dotnet ps [--json]
//   loginu-dotnet profile --pid 1234 [--loginu http://localhost:5341] [--token …]
//                        [--source nom] [--window 2] [--duration 60] [--waits]
//                        [--output profil.jsonl]
//   loginu-dotnet run <projet|dll|exe> [--console] [--profile] [-- arguments]
//   loginu-dotnet env [--shell powershell|cmd|bash|json|launchSettings]
//   loginu-dotnet ef6 install|uninstall <dossier|exe|config> [--dry-run]
//   loginu-dotnet sql < requête.json

return await Cli.RunAsync(args, Console.Out, Console.Error).ConfigureAwait(false);

internal static class Cli
{
    private const string Usage = """
        loginu-dotnet : compagnon .NET de Loginu (profileur CPU en direct, requêtes SQL d'EF).

        Commandes :
          ps [--json]               Liste les processus .NET de l'utilisateur courant.
          profile --pid <pid>       Échantillonne les piles d'appels du processus et les
                                    envoie à Loginu, jusqu'à Ctrl+C.
          run <cible> [-- args]     Lance une application .NET 6+ (projet, dossier de projet,
                                    .dll ou exécutable) : ses requêtes SQL d'EF Core et d'EF6
                                    arrivent dans Loginu, sans modifier son code (startup hook).
          env                       Variables d'environnement qui font la même chose pour une
                                    application lancée ailleurs (Visual Studio, IIS, service).
          ef6 install <cible>       Application .NET Framework (EF6) : copie l'intercepteur de
                                    Loginu et le déclare dans son web.config ou .exe.config.
          ef6 uninstall <cible>     Retire l'intercepteur et les fichiers copiés.
          sql                       Exécute une requête sur SQL Server, PostgreSQL ou Oracle :
                                    demande JSON sur l'entrée standard (provider,
                                    connectionString, password, sql, parameters, maxRows,
                                    timeout, rollback, test), résultat JSON sur la sortie.

        Options communes :
          --loginu <url>             Réception HTTP de Loginu (défaut : http://localhost:5341).
          --token <jeton>           Jeton d'un loginu-server protégé.
          --source <nom>            Nom du flux (défaut : profile-<processus>-<pid>,
                                    sql-<application>).

        Options de profile :
          --window <secondes>       Fenêtre d'envoi (défaut : 2).
          --duration <secondes>     Durée totale (défaut : jusqu'à l'arrêt).
          --waits                   Garde les threads en attente (verrous, E/S, pool inoccupé).
          --output <fichier>        Écrit les piles dans un fichier JSON lignes au lieu de
                                    les envoyer.

        Options de run :
          --console                 Envoie aussi la sortie console (flux console-<application>).
          --profile                 Profile aussi le CPU (flux profile-<application>-<pid>).
          --attached                Arrête l'application quand l'entrée standard se ferme
                                    (utilisé par l'application de bureau).

        Options de env :
          --shell <format>          powershell, cmd, bash, json ou launchSettings (extrait de
                                    launchSettings.json pour Visual Studio).

        Options de ef6 :
          --dry-run                 Montre ce qui serait fait, sans rien modifier.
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
                "run" => await RunAsync(options, output, error).ConfigureAwait(false),
                "env" => await EnvAsync(options, output).ConfigureAwait(false),
                "ef6" => await Ef6Async(options, output).ConfigureAwait(false),
                "sql" => await SqlAsync().ConfigureAwait(false),
                _ => throw new ArgumentException($"Commande inconnue : {args[0]}"),
            };
        }
        catch (FileNotFoundException e)
        {
            await error.WriteLineAsync(e.Message).ConfigureAwait(false);
            return 1;
        }
        catch (Exception e) when (e is UnauthorizedAccessException or IOException or System.Xml.XmlException)
        {
            await error.WriteLineAsync(e.Message).ConfigureAwait(false);
            return 1;
        }
        catch (ArgumentException e)
        {
            await error.WriteLineAsync(e.Message).ConfigureAwait(false);
            await error.WriteLineAsync("loginu-dotnet --help pour l'aide.").ConfigureAwait(false);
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
            : new LoginuSender(
                new Uri(EnsureSlash(options.Value("loginu") ?? "http://localhost:5341")),
                source,
                options.Value("token") ?? LoginuEnvironment.Token(),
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
        // Ctrl+C (ou arrêt demandé par Loginu) : la fenêtre en cours se termine et part, puis
        // le profileur s'arrête.
        void OnCancel(object? sender, ConsoleCancelEventArgs e)
        {
            e.Cancel = true;
            stop.Cancel();
        }
        void OnExit(object? sender, EventArgs e) => stop.Cancel();
        Console.CancelKeyPress += OnCancel;
        AppDomain.CurrentDomain.ProcessExit += OnExit;
        await output.WriteLineAsync(sink is LoginuSender sender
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

    private static async Task<int> RunAsync(Options options, TextWriter output, TextWriter error)
    {
        var target = LaunchTarget.Resolve(
            options.Positional(0) ?? throw new ArgumentException("run : indiquez le projet, la DLL ou l'exécutable à lancer."),
            options.Rest);
        var variables = LoginuEnvironment.Variables(options, target.Name);
        var loginu = new Uri(EnsureSlash(variables["LOGINU_URL"]));
        var token = variables.GetValueOrDefault("LOGINU_TOKEN");
        await using var console = options.Flag("console")
            ? new LoginuSender(loginu, options.Value("console-source") ?? $"console-{target.Name}", token, error)
            : null;
        Func<int, CancellationToken, Task>? profile = null;
        if (options.Flag("profile"))
        {
            if (target.IsProject)
            {
                await error.WriteLineAsync("[loginu] --profile : lancez la DLL ou l'exécutable compilé (dotnet run est un processus intermédiaire).").ConfigureAwait(false);
            }
            else
            {
                profile = (pid, stop) => ProfileLaunchedAsync(pid, target.Name, loginu, token, error, stop);
            }
        }
        using var stop = new CancellationTokenSource();
        void OnCancel(object? sender, ConsoleCancelEventArgs e)
        {
            e.Cancel = true;
            stop.Cancel();
        }
        void OnExit(object? sender, EventArgs e) => stop.Cancel();
        Console.CancelKeyPress += OnCancel;
        AppDomain.CurrentDomain.ProcessExit += OnExit;
        var attached = options.Flag("attached");
        if (attached)
        {
            // Lancé par Loginu : son entrée standard se ferme quand il arrête la session (ou se
            // ferme lui-même), sous Windows comme ailleurs.
            _ = Task.Run(async () =>
            {
                while (await Console.In.ReadLineAsync().ConfigureAwait(false) is not null)
                {
                }
                await stop.CancelAsync().ConfigureAwait(false);
            });
        }
        try
        {
            return await new Launcher(target, variables, output, error) { Attached = attached }.RunAsync(console, profile, stop.Token).ConfigureAwait(false);
        }
        finally
        {
            Console.CancelKeyPress -= OnCancel;
            AppDomain.CurrentDomain.ProcessExit -= OnExit;
        }
    }

    /// <summary>Profil CPU de l'application lancée : son port de diagnostic s'ouvre au démarrage, on l'attend un peu.</summary>
    private static async Task ProfileLaunchedAsync(int pid, string name, Uri loginu, string? token, TextWriter error, CancellationToken stop)
    {
        await using var sink = new LoginuSender(loginu, $"profile-{name}-{pid}", token, error);
        var session = new ProfilerSession(new ProfilerOptions { Pid = pid, Window = TimeSpan.FromSeconds(2) }, sink, error);
        for (var attempt = 0; attempt < 20 && !stop.IsCancellationRequested; attempt++)
        {
            try
            {
                await session.RunAsync(stop).ConfigureAwait(false);
                return;
            }
            catch (ServerNotAvailableException)
            {
                await Task.Delay(250, stop).ConfigureAwait(false);
            }
        }
    }

    private static async Task<int> EnvAsync(Options options, TextWriter output)
    {
        var variables = LoginuEnvironment.Variables(options, options.Value("name") ?? "app");
        if (options.Value("source") is null)
        {
            // Sans nom imposé, le hook prend celui du programme (`sql-<programme>`).
            variables.Remove("LOGINU_SOURCE");
        }
        await output.WriteLineAsync(LoginuEnvironment.Format(variables, options.Value("shell") ?? "text")).ConfigureAwait(false);
        return 0;
    }

    private static async Task<int> Ef6Async(Options options, TextWriter output)
    {
        var action = options.Positional(0);
        var target = Ef6Target.Resolve(options.Positional(1) ?? throw new ArgumentException("ef6 : indiquez le dossier, l'exécutable ou le .config de l'application."));
        var report = action switch
        {
            "install" => Ef6Installer.Install(
                target,
                options.Value("loginu") ?? "http://localhost:5341",
                options.Value("source"),
                Companions.Ef6,
                options.Flag("dry-run")),
            "uninstall" => Ef6Installer.Uninstall(target),
            _ => throw new ArgumentException("ef6 : install ou uninstall."),
        };
        foreach (var line in report)
        {
            await output.WriteLineAsync(line).ConfigureAwait(false);
        }
        return 0;
    }

    /// <summary>
    /// Requête SQL lancée par Loginu : JSON en UTF-8 sur l'entrée et la sortie standard (lus en
    /// octets : la page de code de la console Windows n'intervient pas).
    /// </summary>
    private static async Task<int> SqlAsync()
    {
        string json;
        using (var input = new StreamReader(Console.OpenStandardInput(), new System.Text.UTF8Encoding(false)))
        {
            json = await input.ReadToEndAsync().ConfigureAwait(false);
        }
        var result = await SqlRunner.RunAsync(SqlRequest.Parse(json)).ConfigureAwait(false);
        await using var stdout = Console.OpenStandardOutput();
        await stdout.WriteAsync(System.Text.Encoding.UTF8.GetBytes(result + "\n")).ConfigureAwait(false);
        return 0;
    }

    private static string EnsureSlash(string url) => url.EndsWith('/') ? url : url + "/";
}

/// <summary>Options `--nom valeur`, drapeaux `--nom`, arguments positionnels, et tout ce qui suit `--`.</summary>
internal sealed class Options
{
    private static readonly HashSet<string> Flags = ["json", "waits", "console", "profile", "dry-run", "attached"];
    private readonly Dictionary<string, string?> _values = new(StringComparer.Ordinal);
    private readonly List<string> _positional = [];

    /// <summary>Arguments après `--` (transmis à l'application lancée par `run`).</summary>
    public List<string> Rest { get; } = [];

    public static Options Parse(IEnumerable<string> args)
    {
        var options = new Options();
        using var e = args.GetEnumerator();
        while (e.MoveNext())
        {
            var arg = e.Current;
            if (arg == "--")
            {
                while (e.MoveNext())
                {
                    options.Rest.Add(e.Current);
                }
                break;
            }
            if (!arg.StartsWith("--", StringComparison.Ordinal))
            {
                options._positional.Add(arg);
                continue;
            }
            var name = arg[2..];
            // `--loggy` : nom de l'option dans les versions ≤ 0.2 (Loggy), encore accepté.
            if (name == "loggy")
            {
                name = "loginu";
            }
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

    public string? Positional(int index) => index < _positional.Count ? _positional[index] : null;

    public bool Flag(string name) => _values.ContainsKey(name);

    public string? Value(string name) => _values.GetValueOrDefault(name);

    public int? Int(string name) => Value(name) is { } v
        ? int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i) ? i : throw new ArgumentException($"--{name} : nombre attendu")
        : null;

    public double? Double(string name) => Value(name) is { } v
        ? double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && d > 0 ? d : throw new ArgumentException($"--{name} : nombre positif attendu")
        : null;
}
