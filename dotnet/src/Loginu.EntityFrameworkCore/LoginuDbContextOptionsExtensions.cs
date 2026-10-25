using System.Collections.Concurrent;
using Loginu.Sql;
using Microsoft.EntityFrameworkCore;

namespace Loginu.EntityFrameworkCore;

public static class LoginuDbContextOptionsExtensions
{
    /// <summary>Un intercepteur par destination, partagé par tous les DbContext.</summary>
    private static readonly ConcurrentDictionary<string, LoginuSqlInterceptor> Shared = new();

    /// <summary>
    /// Envoie les requêtes SQL de ce DbContext à Loginu. Appelable à chaque configuration
    /// (`AddDbContext`, `OnConfiguring`) : un même intercepteur, et sa file d'envoi, sert
    /// tous les contextes qui visent la même destination.
    /// </summary>
    public static DbContextOptionsBuilder AddLoginu(this DbContextOptionsBuilder builder, Action<LoginuSqlOptions> configure)
    {
        ArgumentNullException.ThrowIfNull(builder);
        ArgumentNullException.ThrowIfNull(configure);
        var options = new LoginuSqlOptions();
        configure(options);
        var key = $"{options.LoginuUrl}|{options.SourceName}|{options.FilePath}";
        return builder.AddInterceptors(Shared.GetOrAdd(key, _ => new LoginuSqlInterceptor(options)));
    }

    /// <summary>Envoie les requêtes SQL à la réception HTTP de Loginu (`http://localhost:5341` par exemple).</summary>
    public static DbContextOptionsBuilder AddLoginu(this DbContextOptionsBuilder builder, Uri loginuUrl) =>
        builder.AddLoginu(o => o.LoginuUrl = loginuUrl);
}
