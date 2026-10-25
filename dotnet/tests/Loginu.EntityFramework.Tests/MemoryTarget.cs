using System.Text.Json;
using Loginu.Sql;

namespace Loginu.EntityFramework.Tests;

/// <summary>Destination en mémoire : les lignes JSON envoyées, relues en objets.</summary>
internal sealed class MemoryTarget : ISqlEventTarget
{
    private readonly List<string> _lines = [];

    public Task WriteAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken)
    {
        lock (_lines)
        {
            _lines.AddRange(lines);
        }
        return Task.CompletedTask;
    }

    public List<JsonElement> Events
    {
        get
        {
            lock (_lines)
            {
                return _lines.Select(l => JsonDocument.Parse(l).RootElement).ToList();
            }
        }
    }

    /// <summary>Options de test : envoi manuel (`FlushAsync`), seuil « lent » bas.</summary>
    public static (LoginuSqlOptions Options, SqlEventSender Sender, MemoryTarget Target) Create()
    {
        var options = new LoginuSqlOptions
        {
            FlushInterval = TimeSpan.FromHours(1),
            SlowQueryThreshold = TimeSpan.FromMilliseconds(15),
        };
        var target = new MemoryTarget();
        return (options, new SqlEventSender(options, [target]), target);
    }
}
