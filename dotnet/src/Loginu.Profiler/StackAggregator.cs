using System.Globalization;
using System.Text;
using System.Text.Json;

namespace Loginu.Profiler;

/// <summary>Un échantillon : la pile d'un thread à un instant (cadres de la racine à la feuille).</summary>
internal readonly record struct Sample(DateTime TimestampUtc, int ThreadId, IReadOnlyList<string> Frames, double WeightMs);

/// <summary>
/// Cumule les échantillons par fenêtre de temps (100 ms), thread et pile, puis les écrit en
/// lignes JSON pour Loginu : mêmes champs que les profils CPU importés (`frames` : pile
/// repliée `racine;…;feuille`, `samples`, `weight` en ms, `thread`), avec l'horodatage, le
/// processus et la fonction en haut de la pile en message.
/// </summary>
internal sealed class StackAggregator
{
    private readonly TimeSpan _bucket;
    private readonly string _process;
    private readonly int _pid;
    private readonly Dictionary<(long Bucket, int Thread, string Stack), Cell> _cells = new();

    private sealed class Cell
    {
        public DateTime First;
        public int Samples;
        public double Weight;
        public string Leaf = "";
    }

    public StackAggregator(string process, int pid, TimeSpan? bucket = null)
    {
        _process = process;
        _pid = pid;
        _bucket = bucket ?? TimeSpan.FromMilliseconds(100);
    }

    public int Count => _cells.Count;

    public void Add(Sample sample)
    {
        if (sample.Frames.Count == 0)
        {
            return;
        }
        var stack = string.Join(';', sample.Frames.Select(Clean));
        var bucket = sample.TimestampUtc.Ticks / _bucket.Ticks;
        if (!_cells.TryGetValue((bucket, sample.ThreadId, stack), out var cell))
        {
            cell = new Cell { First = sample.TimestampUtc, Leaf = Clean(sample.Frames[^1]) };
            _cells[(bucket, sample.ThreadId, stack)] = cell;
        }
        if (sample.TimestampUtc < cell.First)
        {
            cell.First = sample.TimestampUtc;
        }
        cell.Samples++;
        cell.Weight += sample.WeightMs;
    }

    /// <summary>Lignes JSON, dans l'ordre chronologique ; vide l'agrégateur.</summary>
    public List<string> Drain()
    {
        var lines = new List<string>(_cells.Count);
        foreach (var ((_, thread, stack), cell) in _cells.OrderBy(c => c.Value.First).ThenBy(c => c.Key.Thread))
        {
            lines.Add(Line(cell, thread, stack));
        }
        _cells.Clear();
        return lines;
    }

    private string Line(Cell cell, int thread, string stack)
    {
        using var buffer = new MemoryStream();
        using (var json = new Utf8JsonWriter(buffer))
        {
            json.WriteStartObject();
            json.WriteString("timestamp", cell.First.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture));
            json.WriteString("message", cell.Leaf);
            json.WriteString("thread", thread.ToString(CultureInfo.InvariantCulture));
            json.WriteString("process", _process);
            json.WriteNumber("pid", _pid);
            json.WriteString("frames", stack);
            json.WriteNumber("samples", cell.Samples);
            json.WriteNumber("weight", Math.Round(cell.Weight, 3));
            json.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.ToArray());
    }

    /// <summary>
    /// Nom d'un cadre sans ses paramètres (`OrderService.Load(int)` → `OrderService.Load`), ni
    /// `;` qui sépare les cadres d'une pile repliée.
    /// </summary>
    internal static string Clean(string frame)
    {
        var paren = frame.IndexOf('(', StringComparison.Ordinal);
        var name = paren > 0 ? frame[..paren] : frame;
        return name.Replace(';', ',').Trim();
    }
}
