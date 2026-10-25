using System.Runtime.CompilerServices;
using System.Text.Json;

namespace Loginu.Profiler.Tests;

public class ProfilerSessionTests
{
    /// <summary>
    /// Le processus de test se profile lui-même (EventPipe le permet) pendant qu'un thread
    /// calcule dans une méthode connue : sa pile doit apparaître, nommée.
    /// </summary>
    [Fact]
    public async Task Echantillonne_les_piles_d_un_processus_dotnet()
    {
        using var stop = new CancellationTokenSource();
        var busy = Task.Run(() => Spin(stop.Token));
        var sink = new MemorySink();
        var session = new ProfilerSession(
            new ProfilerOptions { Pid = Environment.ProcessId, Window = TimeSpan.FromSeconds(1), Duration = TimeSpan.FromSeconds(2) },
            sink,
            TextWriter.Null);

        await session.RunAsync(CancellationToken.None);
        await stop.CancelAsync();
        await busy;

        Assert.True(session.Samples > 0);
        var frames = sink.Lines
            .Select(l => JsonDocument.Parse(l).RootElement.GetProperty("frames").GetString()!)
            .ToList();
        Assert.Contains(frames, f => f.Contains($"{nameof(ProfilerSessionTests)}.{nameof(Spin)}", StringComparison.Ordinal));
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static double Spin(CancellationToken token)
    {
        double total = 0;
        while (!token.IsCancellationRequested)
        {
            for (var i = 0; i < 100_000; i++)
            {
                total += Math.Sqrt(i);
            }
        }
        return total;
    }

    private sealed class MemorySink : ISink
    {
        public List<string> Lines { get; } = [];

        public Task SendAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken)
        {
            lock (Lines)
            {
                Lines.AddRange(lines);
            }
            return Task.CompletedTask;
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
