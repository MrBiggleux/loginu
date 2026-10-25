using System.Data.Common;
using System.Data.Entity.Infrastructure.Interception;
using Loginu.EntityFramework6;
using Microsoft.Data.Sqlite;

namespace Loginu.EntityFramework.Tests;

/// <summary>
/// EF6 sans base de données : l'intercepteur est appelé comme le ferait EF6, avec une vraie
/// commande ADO.NET (SQLite) et le contexte d'interception d'EF6.
/// </summary>
public sealed class Ef6Tests
{
    [Fact]
    public async Task Mesure_et_envoie_une_commande_ef6()
    {
        var (options, sender, target) = MemoryTarget.Create();
        using var interceptor = new LoginuEf6Interceptor(options, sender);
        using var command = new SqliteCommand("DELETE FROM Orders WHERE Customer = @customer");
        command.Parameters.AddWithValue("@customer", "bob");
        var context = new DbCommandInterceptionContext<int>();

        interceptor.NonQueryExecuting(command, context);
        await Task.Delay(30);
        context.Result = 3;
        interceptor.NonQueryExecuted(command, context);
        await sender.FlushAsync();

        var e = target.Events.Single();
        Assert.Equal("NonQuery", e.GetProperty("kind").GetString());
        Assert.Equal(3, e.GetProperty("rows").GetInt64());
        Assert.True(e.GetProperty("duration").GetDouble() >= 25);
        // Au-delà du seuil (15 ms dans les tests) : avertissement.
        Assert.Equal("WARN", e.GetProperty("level").GetString());
        Assert.Equal("bob", e.GetProperty("parameters").GetProperty("@customer").GetString());
    }

    [Fact]
    public async Task Signale_une_commande_ef6_en_erreur()
    {
        var (options, sender, target) = MemoryTarget.Create();
        using var interceptor = new LoginuEf6Interceptor(options, sender);
        using var command = new SqliteCommand("SELECT * FROM Missing");
        var context = new DbCommandInterceptionContext<DbDataReader>();

        interceptor.ReaderExecuting(command, context);
        context.Exception = new InvalidOperationException("no such table: Missing");
        interceptor.ReaderExecuted(command, context);
        await sender.FlushAsync();

        var e = target.Events.Single();
        Assert.Equal("ERROR", e.GetProperty("level").GetString());
        Assert.Equal("no such table: Missing", e.GetProperty("error").GetString());
        Assert.False(e.TryGetProperty("rows", out _));
    }
}
