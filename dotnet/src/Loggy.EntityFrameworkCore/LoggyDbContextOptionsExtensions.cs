using System.Collections.Concurrent;
using Loggy.Sql;
using Microsoft.EntityFrameworkCore;

namespace Loggy.EntityFrameworkCore;

public static class LoggyDbContextOptionsExtensions
{
    /// <summary>Un intercepteur par destination, partagé par tous les DbContext.</summary>
    private static readonly ConcurrentDictionary<string, LoggySqlInterceptor> Shared = new();

    /// <summary>
    /// Envoie les requêtes SQL de ce DbContext à Loginu. Appelable à chaque configuration
    /// (`AddDbContext`, `OnConfiguring`) : un même intercepteur, et sa file d'envoi, sert
    /// tous les contextes qui visent la même destination.
    /// </summary>
    public static DbContextOptionsBuilder AddLoggy(this DbContextOptionsBuilder builder, Action<LoggySqlOptions> configure)
    {
        ArgumentNullException.ThrowIfNull(builder);
        ArgumentNullException.ThrowIfNull(configure);
        var options = new LoggySqlOptions();
        configure(options);
        var key = $"{options.LoggyUrl}|{options.SourceName}|{options.FilePath}";
        return builder.AddInterceptors(Shared.GetOrAdd(key, _ => new LoggySqlInterceptor(options)));
    }

    /// <summary>Envoie les requêtes SQL à la réception HTTP de Loginu (`http://localhost:5341` par exemple).</summary>
    public static DbContextOptionsBuilder AddLoggy(this DbContextOptionsBuilder builder, Uri loggyUrl) =>
        builder.AddLoggy(o => o.LoggyUrl = loggyUrl);
}
