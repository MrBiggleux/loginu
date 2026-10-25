using Loginu.Sql;
using Loginu.StartupHook;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Loginu.EntityFramework.Tests;

/// <summary>Contexte propre à ces tests : ses requêtes se distinguent de celles des autres tests (l'écoute est globale).</summary>
public sealed class HookContext(DbContextOptions<HookContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
}

/// <summary>
/// Startup hook : les requêtes d'un DbContext sans intercepteur, lues sur le
/// DiagnosticListener d'EF Core.
/// </summary>
public sealed class StartupHookTests : IDisposable
{
    private readonly SqliteConnection _connection = new("Data Source=:memory:");
    private readonly MemoryTarget _target;
    private readonly SqlEventSender _sender;
    private readonly IDisposable _capture;

    public StartupHookTests()
    {
        _connection.Open();
        var (options, sender, target) = MemoryTarget.Create();
        _target = target;
        _sender = sender;
        _capture = SqlCapture.Start(options, () => sender);
    }

    private HookContext Context() => new(new DbContextOptionsBuilder<HookContext>().UseSqlite(_connection).Options);

    private List<System.Text.Json.JsonElement> Events() =>
        _target.Events.Where(e => e.TryGetProperty("context", out var c) && c.GetString() == nameof(HookContext)).ToList();

    [Fact]
    public async Task Capture_les_requetes_sans_intercepteur_avec_les_lignes_lues()
    {
        using (var db = Context())
        {
            db.Database.EnsureCreated();
            db.Orders.AddRange(new Order { Customer = "ana", Total = 1 }, new Order { Customer = "ana", Total = 2 }, new Order { Customer = "bob", Total = 3 });
            await db.SaveChangesAsync();
            var name = "ana";
            Assert.Equal(2, (await db.Orders.Where(o => o.Customer == name).ToListAsync()).Count);
            Assert.NotNull(await db.Orders.OrderBy(o => o.Id).FirstAsync());
            Assert.Empty(await db.Orders.Where(o => o.Customer == "personne").ToListAsync());
        }
        await _sender.FlushAsync();

        var readers = Events().Where(e => e.GetProperty("kind").GetString() == "Reader" && e.GetProperty("message").GetString()!.StartsWith("SELECT", StringComparison.Ordinal)).ToList();
        Assert.Equal([2L, 1L, 0L], readers.Select(e => e.GetProperty("rows").GetInt64()));
        Assert.All(readers, e => Assert.Equal("LinqQuery", e.GetProperty("commandSource").GetString()));
        Assert.Equal("ana", readers[0].GetProperty("parameters").EnumerateObject().Single().Value.GetString());
        // SaveChanges : une ligne générée (`RETURNING`) lue par insertion.
        var inserts = Events().Where(e => e.GetProperty("commandSource").GetString() == "SaveChanges").ToList();
        Assert.NotEmpty(inserts);
        Assert.Equal(3, inserts.Sum(e => e.GetProperty("rows").GetInt64()));
    }

    [Fact]
    public async Task Capture_les_modifications_et_les_erreurs()
    {
        using (var db = Context())
        {
            db.Database.EnsureCreated();
            await db.Database.ExecuteSqlRawAsync("INSERT INTO Orders (Customer, Total) VALUES ('chloe', 5)");
            await Assert.ThrowsAsync<SqliteException>(() => db.Database.ExecuteSqlRawAsync("SELECT * FROM Absente"));
        }
        await _sender.FlushAsync();

        var insert = Events().Single(e => e.GetProperty("message").GetString()!.StartsWith("INSERT", StringComparison.Ordinal));
        Assert.Equal("NonQuery", insert.GetProperty("kind").GetString());
        Assert.Equal(1, insert.GetProperty("rows").GetInt64());
        var failed = Events().Single(e => e.GetProperty("message").GetString() == "SELECT * FROM Absente");
        Assert.Equal("ERROR", failed.GetProperty("level").GetString());
        Assert.Contains("no such table", failed.GetProperty("error").GetString(), StringComparison.Ordinal);
    }

    [Fact]
    public void Lit_les_options_dans_l_environnement()
    {
        Environment.SetEnvironmentVariable("LOGINU_SLOW_MS", "250");
        Environment.SetEnvironmentVariable("LOGINU_SQL_VALUES", "false");
        try
        {
            var options = LoginuSqlOptions.FromEnvironment("http://srv-logs:5341", "sql-commandes");
            Assert.Equal(new Uri("http://srv-logs:5341"), options.LoginuUrl);
            Assert.Equal("sql-commandes", options.SourceName);
            Assert.Equal(TimeSpan.FromMilliseconds(250), options.SlowQueryThreshold);
            Assert.False(options.IncludeParameterValues);
            Assert.Null(LoginuSqlOptions.FromEnvironment("off").LoginuUrl);
            Assert.Equal(LoginuSqlOptions.DefaultLoginuUrl, LoginuSqlOptions.FromEnvironment().LoginuUrl);
        }
        finally
        {
            Environment.SetEnvironmentVariable("LOGINU_SLOW_MS", null);
            Environment.SetEnvironmentVariable("LOGINU_SQL_VALUES", null);
        }
    }

    [Fact]
    public void Lit_encore_les_variables_de_loggy()
    {
        // Versions ≤ 0.2 : `LOGGY_*`, lues quand la variable `LOGINU_*` manque.
        Environment.SetEnvironmentVariable("LOGGY_SOURCE", "sql-ancien");
        Environment.SetEnvironmentVariable("LOGGY_SLOW_MS", "120");
        Environment.SetEnvironmentVariable("LOGINU_SLOW_MS", "80");
        try
        {
            var options = LoginuSqlOptions.FromEnvironment("http://srv-logs:5341");
            Assert.Equal("sql-ancien", options.SourceName);
            Assert.Equal(TimeSpan.FromMilliseconds(80), options.SlowQueryThreshold);
        }
        finally
        {
            Environment.SetEnvironmentVariable("LOGGY_SOURCE", null);
            Environment.SetEnvironmentVariable("LOGGY_SLOW_MS", null);
            Environment.SetEnvironmentVariable("LOGINU_SLOW_MS", null);
        }
    }

    public void Dispose()
    {
        _capture.Dispose();
        _sender.Dispose();
        _connection.Dispose();
    }
}
