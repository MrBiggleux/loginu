using System.Data.Common;
using System.Runtime.CompilerServices;
using Loginu.Sql;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Loginu.EntityFrameworkCore;

/// <summary>
/// Intercepteur EF Core : chaque commande exécutée devient un évènement envoyé à Loginu, en
/// arrière-plan. Une lecture est envoyée à la fermeture de son lecteur (enveloppé pour en
/// compter les lignes), avec le nombre de lignes lues et la durée totale (exécution et
/// lecture).
///
/// À créer une seule fois et à partager entre les DbContext (il possède la file d'envoi) :
/// <code>
/// var loginu = new LoginuSqlInterceptor(new LoginuSqlOptions { LoginuUrl = new Uri("http://localhost:5341") });
/// services.AddDbContext&lt;CommandesContext&gt;(o => o.UseSqlServer(cs).AddInterceptors(loginu));
/// </code>
/// </summary>
public sealed class LoginuSqlInterceptor : DbCommandInterceptor, IDisposable
{
    private readonly LoginuSqlOptions _options;
    private readonly SqlEventSender _sender;
    /// <summary>Lectures en cours : origine de la commande, gardée jusqu'à la fermeture du lecteur.</summary>
    private readonly ConditionalWeakTable<DbCommand, ReaderInfo> _readers = new();

    private sealed class ReaderInfo
    {
        public string? CommandSource { get; init; }
        public string? Context { get; init; }
    }

    public LoginuSqlInterceptor(LoginuSqlOptions options)
        : this(options, new SqlEventSender(options))
    {
    }

    /// <summary>Avec une file d'envoi fournie (destinations personnalisées, tests).</summary>
    public LoginuSqlInterceptor(LoginuSqlOptions options, SqlEventSender sender)
    {
        _options = options;
        _sender = sender;
    }

    public SqlEventSender Sender => _sender;

    public override DbDataReader ReaderExecuted(DbCommand command, CommandExecutedEventData eventData, DbDataReader result)
    {
        Remember(command, eventData);
        return new CountingDataReader(result);
    }

    public override ValueTask<DbDataReader> ReaderExecutedAsync(
        DbCommand command,
        CommandExecutedEventData eventData,
        DbDataReader result,
        CancellationToken cancellationToken = default)
    {
        Remember(command, eventData);
        return ValueTask.FromResult<DbDataReader>(new CountingDataReader(result));
    }

    public override InterceptionResult DataReaderDisposing(DbCommand command, DataReaderDisposingEventData eventData, InterceptionResult result)
    {
        _readers.TryGetValue(command, out var info);
        _readers.Remove(command);
        var e = SqlEventFactory.Create(command, "Reader", eventData.Duration, eventData.StartTime, _options);
        e.Rows = eventData.DataReader is CountingDataReader counting ? counting.Rows : eventData.ReadCount;
        e.CommandSource = info?.CommandSource;
        e.Context = info?.Context ?? eventData.Context?.GetType().Name;
        _sender.Enqueue(e);
        return result;
    }

    public override int NonQueryExecuted(DbCommand command, CommandExecutedEventData eventData, int result)
    {
        Send(command, eventData, "NonQuery", result);
        return result;
    }

    public override ValueTask<int> NonQueryExecutedAsync(
        DbCommand command,
        CommandExecutedEventData eventData,
        int result,
        CancellationToken cancellationToken = default)
    {
        Send(command, eventData, "NonQuery", result);
        return ValueTask.FromResult(result);
    }

    public override object? ScalarExecuted(DbCommand command, CommandExecutedEventData eventData, object? result)
    {
        Send(command, eventData, "Scalar", null);
        return result;
    }

    public override ValueTask<object?> ScalarExecutedAsync(
        DbCommand command,
        CommandExecutedEventData eventData,
        object? result,
        CancellationToken cancellationToken = default)
    {
        Send(command, eventData, "Scalar", null);
        return ValueTask.FromResult(result);
    }

    public override void CommandFailed(DbCommand command, CommandErrorEventData eventData) => Fail(command, eventData);

    public override Task CommandFailedAsync(DbCommand command, CommandErrorEventData eventData, CancellationToken cancellationToken = default)
    {
        Fail(command, eventData);
        return Task.CompletedTask;
    }

    private void Remember(DbCommand command, CommandExecutedEventData eventData) =>
        _readers.AddOrUpdate(command, new ReaderInfo
        {
            CommandSource = eventData.CommandSource.ToString(),
            Context = eventData.Context?.GetType().Name,
        });

    private void Send(DbCommand command, CommandExecutedEventData eventData, string kind, long? rows)
    {
        var e = SqlEventFactory.Create(command, kind, eventData.Duration, eventData.StartTime, _options);
        // `-1` : nombre de lignes inconnu (instruction sans effet de ligne, procédure…).
        e.Rows = rows is >= 0 ? rows : null;
        e.CommandSource = eventData.CommandSource.ToString();
        e.Context = eventData.Context?.GetType().Name;
        _sender.Enqueue(e);
    }

    private void Fail(DbCommand command, CommandErrorEventData eventData)
    {
        _readers.Remove(command);
        var e = SqlEventFactory.Create(command, eventData.ExecuteMethod.ToString(), eventData.Duration, eventData.StartTime, _options);
        e.Error = eventData.Exception.Message;
        e.CommandSource = eventData.CommandSource.ToString();
        e.Context = eventData.Context?.GetType().Name;
        _sender.Enqueue(e);
    }

    public void Dispose() => _sender.Dispose();
}
