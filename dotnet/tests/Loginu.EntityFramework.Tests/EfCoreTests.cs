using System.Diagnostics;
using Loginu.EntityFrameworkCore;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Loginu.EntityFramework.Tests;

public sealed class Order
{
    public int Id { get; set; }
    public string Customer { get; set; } = "";
    public decimal Total { get; set; }
}

public sealed class OrdersContext(DbContextOptions<OrdersContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
}

public sealed class EfCoreTests : IDisposable
{
    private readonly SqliteConnection _connection = new("Data Source=:memory:");
    private readonly MemoryTarget _target;
    private readonly LoginuSqlInterceptor _interceptor;

    public EfCoreTests()
    {
        _connection.Open();
        var (options, sender, target) = MemoryTarget.Create();
        _target = target;
        _interceptor = new LoginuSqlInterceptor(options, sender);
    }

    private OrdersContext Context() =>
        new(new DbContextOptionsBuilder<OrdersContext>().UseSqlite(_connection).AddInterceptors(_interceptor).Options);

    [Fact]
    public async Task Envoie_les_requetes_avec_parametres_lignes_et_contexte()
    {
        using (var db = Context())
        {
            db.Database.EnsureCreated();
            db.Orders.AddRange(new Order { Customer = "alice", Total = 12.5m }, new Order { Customer = "bob", Total = 40m });
            await db.SaveChangesAsync();
            var name = "alice";
            Assert.Single(await db.Orders.Where(o => o.Customer == name).ToListAsync());
        }
        await _interceptor.Sender.FlushAsync();

        var select = _target.Events.Last(e => e.GetProperty("message").GetString()!.Contains("WHERE", StringComparison.Ordinal));
        Assert.Equal("Reader", select.GetProperty("kind").GetString());
        Assert.Equal(1, select.GetProperty("rows").GetInt64());
        Assert.Equal("LinqQuery", select.GetProperty("commandSource").GetString());
        Assert.Equal("OrdersContext", select.GetProperty("context").GetString());
        Assert.Equal("db", select.GetProperty("operation").GetString());
        Assert.Equal("alice", select.GetProperty("parameters").EnumerateObject().Single().Value.GetString());
        Assert.True(select.GetProperty("duration").GetDouble() >= 0);
        Assert.Contains(_target.Events, e => e.GetProperty("commandSource").GetString() == "SaveChanges");
    }

    [Fact]
    public async Task Masque_les_parametres_sensibles_et_signale_les_erreurs()
    {
        using (var db = Context())
        {
            db.Database.EnsureCreated();
            await db.Database.ExecuteSqlRawAsync(
                "UPDATE Orders SET Customer = @customer WHERE Customer = @password",
                new SqliteParameter("@customer", "chloe"),
                new SqliteParameter("@password", "s3cret"));
            await Assert.ThrowsAsync<SqliteException>(() => db.Database.ExecuteSqlRawAsync("SELECT * FROM Missing"));
        }
        await _interceptor.Sender.FlushAsync();

        var update = _target.Events.Single(e => e.GetProperty("message").GetString()!.StartsWith("UPDATE", StringComparison.Ordinal));
        var parameters = update.GetProperty("parameters");
        Assert.Equal("chloe", parameters.GetProperty("@customer").GetString());
        Assert.Equal("***", parameters.GetProperty("@password").GetString());
        Assert.Equal(0, update.GetProperty("rows").GetInt64());

        var failed = _target.Events.Single(e => e.GetProperty("message").GetString() == "SELECT * FROM Missing");
        Assert.Equal("ERROR", failed.GetProperty("level").GetString());
        Assert.Contains("no such table", failed.GetProperty("error").GetString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Relie_la_requete_a_l_activite_en_cours()
    {
        using var activity = new Activity("GET /orders").SetIdFormat(ActivityIdFormat.W3C).Start();
        using (var db = Context())
        {
            db.Database.EnsureCreated();
            await db.Orders.CountAsync();
        }
        await _interceptor.Sender.FlushAsync();

        var count = _target.Events.Last();
        Assert.Equal(activity.TraceId.ToHexString(), count.GetProperty("traceId").GetString());
        Assert.Equal(activity.SpanId.ToHexString(), count.GetProperty("spanId").GetString());
    }

    public void Dispose()
    {
        _interceptor.Dispose();
        _connection.Dispose();
    }
}
