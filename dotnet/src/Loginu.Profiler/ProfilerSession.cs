using System.Diagnostics.Tracing;
using Microsoft.Diagnostics.NETCore.Client;
using Microsoft.Diagnostics.Tracing;
using Microsoft.Diagnostics.Tracing.Etlx;
using Microsoft.Diagnostics.Tracing.Parsers;

namespace Loginu.Profiler;

/// <summary>Réglages d'une session de profilage.</summary>
internal sealed record ProfilerOptions
{
    public required int Pid { get; init; }
    /// <summary>Durée d'une fenêtre : les piles en sont envoyées à sa fin.</summary>
    public TimeSpan Window { get; init; } = TimeSpan.FromSeconds(2);
    /// <summary>Durée totale (`null` : jusqu'à l'arrêt).</summary>
    public TimeSpan? Duration { get; init; }
    /// <summary>
    /// Garde aussi les threads en attente ou dans du code natif (verrous, E/S, pool de
    /// threads inoccupé) : utile pour le temps d'une requête, trompeur pour le CPU.
    /// </summary>
    public bool IncludeWaits { get; init; }
}

/// <summary>
/// Profilage d'un processus .NET par EventPipe (port de diagnostic : même utilisateur, pas de
/// droits d'administrateur) : `Microsoft-DotNETCore-SampleProfiler` relève la pile de chaque
/// thread environ toutes les millisecondes.
///
/// Le flux est enregistré par fenêtres successives (2 s par défaut) : chaque fenêtre se
/// termine par le « rundown » du runtime, qui décrit les méthodes compilées, et TraceEvent en
/// déduit les noms des méthodes de chaque pile. La fenêtre suivante démarre aussitôt, pendant
/// que la précédente est lue et envoyée.
/// </summary>
internal sealed class ProfilerSession
{
    private const string SampleProfiler = "Microsoft-DotNETCore-SampleProfiler";
    private const string Runtime = "Microsoft-Windows-DotNETRuntime";
    /// <summary>Durée d'un échantillon : la période du SampleProfiler.</summary>
    private const double SampleMs = 1.0;

    private readonly ProfilerOptions _options;
    private readonly ISink _sink;
    private readonly TextWriter _log;

    public ProfilerSession(ProfilerOptions options, ISink sink, TextWriter log)
    {
        _options = options;
        _sink = sink;
        _log = log;
    }

    /// <summary>Nombre total d'échantillons lus (piles gardées).</summary>
    public long Samples { get; private set; }

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var client = new DiagnosticsClient(_options.Pid);
        var name = ProcessList.NameOf(_options.Pid);
        var providers = new List<EventPipeProvider>
        {
            new(SampleProfiler, EventLevel.Informational),
            // Chargement des méthodes (JIT) et des modules : noms des cadres de pile.
            new(Runtime, EventLevel.Informational, (long)ClrTraceEventParser.Keywords.Default),
        };
        var end = _options.Duration is { } duration ? DateTime.UtcNow + duration : DateTime.MaxValue;
        Task? previous = null;
        while (!cancellationToken.IsCancellationRequested && DateTime.UtcNow < end)
        {
            var path = Path.Combine(Path.GetTempPath(), $"loginu-{_options.Pid}-{Guid.NewGuid():N}.nettrace");
            var window = _options.Window;
            if (end - DateTime.UtcNow < window)
            {
                window = end - DateTime.UtcNow;
            }
            await RecordAsync(client, providers, path, window, cancellationToken).ConfigureAwait(false);
            if (previous is not null)
            {
                await previous.ConfigureAwait(false);
            }
            // Lecture et envoi pendant l'enregistrement de la fenêtre suivante.
            previous = Task.Run(() => ProcessAsync(path, name, CancellationToken.None), CancellationToken.None);
        }
        if (previous is not null)
        {
            await previous.ConfigureAwait(false);
        }
    }

    private static async Task RecordAsync(
        DiagnosticsClient client,
        List<EventPipeProvider> providers,
        string path,
        TimeSpan window,
        CancellationToken cancellationToken)
    {
        using var session = client.StartEventPipeSession(providers, requestRundown: true, circularBufferMB: 256);
        await using var file = File.Create(path);
        var copy = session.EventStream.CopyToAsync(file, CancellationToken.None);
        try
        {
            await Task.Delay(window, cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // Arrêt demandé : la fenêtre en cours est terminée normalement (rundown compris).
        }
        await session.StopAsync(CancellationToken.None).ConfigureAwait(false);
        await copy.ConfigureAwait(false);
    }

    private async Task ProcessAsync(string path, string process, CancellationToken cancellationToken)
    {
        var aggregator = new StackAggregator(process, _options.Pid);
        string? etlx = null;
        try
        {
            etlx = TraceLog.CreateFromEventPipeDataFile(path);
            using var trace = new TraceLog(etlx);
            foreach (var sample in ReadSamples(trace, _options.IncludeWaits))
            {
                aggregator.Add(sample);
                Samples++;
            }
        }
        catch (Exception e) when (e is IOException or InvalidOperationException or FormatException)
        {
            await _log.WriteLineAsync($"Fenêtre illisible ({e.Message}) : ignorée.").ConfigureAwait(false);
        }
        finally
        {
            TryDelete(path);
            if (etlx is not null)
            {
                TryDelete(etlx);
            }
        }
        if (aggregator.Count > 0)
        {
            await _sink.SendAsync(aggregator.Drain(), cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>Échantillons du SampleProfiler, piles résolues en noms de méthodes.</summary>
    internal static IEnumerable<Sample> ReadSamples(TraceLog trace, bool includeWaits)
    {
        foreach (var ev in trace.Events)
        {
            if (ev.ProviderName != SampleProfiler || !ev.EventName.Contains("Sample", StringComparison.Ordinal))
            {
                continue;
            }
            // Type 1 : code managé en cours d'exécution ; 2 : code natif ou attente.
            var external = ev.PayloadByName("Type") is uint type && type == 2;
            if (external && !includeWaits)
            {
                continue;
            }
            var frames = new List<string>();
            for (var frame = ev.CallStack(); frame is not null; frame = frame.Caller)
            {
                var name = frame.CodeAddress.FullMethodName;
                if (string.IsNullOrEmpty(name))
                {
                    var module = frame.CodeAddress.ModuleName;
                    name = string.IsNullOrEmpty(module) ? "?" : $"{module}!?";
                }
                frames.Add(name);
            }
            if (frames.Count == 0)
            {
                continue;
            }
            frames.Reverse();
            if (external)
            {
                frames.Add("[natif ou attente]");
            }
            yield return new Sample(ev.TimeStamp.ToUniversalTime(), ev.ThreadID, frames, SampleMs);
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
