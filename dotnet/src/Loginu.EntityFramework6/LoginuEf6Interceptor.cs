using System;
using System.Data.Common;
using System.Data.Entity.Infrastructure.Interception;
using System.Diagnostics;
using System.Linq;
using Loginu.Sql;

namespace Loginu.EntityFramework6
{
    /// <summary>
    /// Intercepteur Entity Framework 6 : chaque commande exécutée devient un évènement envoyé
    /// à Loginu, en arrière-plan. EF6 ne signale pas la fermeture d'un lecteur : la durée d'une
    /// lecture s'arrête au début du résultat, sans le nombre de lignes lues.
    ///
    /// <code>
    /// LoginuEntityFramework6.Install(new LoginuSqlOptions { LoginuUrl = new Uri("http://localhost:5341") });
    /// </code>
    ///
    /// Ou sans code, dans le web.config / app.config (ce qu'écrit `loginu-dotnet ef6 install`) :
    /// <code>
    /// &lt;entityFramework&gt;&lt;interceptors&gt;
    ///   &lt;interceptor type="Loginu.EntityFramework6.LoginuEf6Interceptor, Loginu.EntityFramework6"&gt;
    ///     &lt;parameters&gt;&lt;parameter value="http://localhost:5341" /&gt;&lt;/parameters&gt;
    ///   &lt;/interceptor&gt;
    /// &lt;/interceptors&gt;&lt;/entityFramework&gt;
    /// </code>
    /// </summary>
    public sealed class LoginuEf6Interceptor : IDbCommandInterceptor, IDisposable
    {
        private const string StartKey = "Loginu.Start";
        private readonly LoginuSqlOptions _options;
        private readonly SqlEventSender _sender;

        private sealed class Start
        {
            public Start()
            {
                Time = DateTimeOffset.UtcNow;
                Watch = Stopwatch.StartNew();
            }

            public DateTimeOffset Time { get; }
            public Stopwatch Watch { get; }
        }

        public LoginuEf6Interceptor(LoginuSqlOptions options)
            : this(options, new SqlEventSender(options))
        {
        }

        /// <summary>Déclaré dans le .config sans paramètre : options des variables d'environnement (`LOGINU_URL`…).</summary>
        public LoginuEf6Interceptor()
            : this(LoginuSqlOptions.FromEnvironment())
        {
        }

        /// <summary>Déclaré dans le .config : adresse de Loginu (`off` : pas d'envoi HTTP), le reste des variables d'environnement.</summary>
        public LoginuEf6Interceptor(string loginuUrl)
            : this(LoginuSqlOptions.FromEnvironment(loginuUrl))
        {
        }

        /// <summary>Déclaré dans le .config : adresse de Loginu et nom du flux.</summary>
        public LoginuEf6Interceptor(string loginuUrl, string source)
            : this(LoginuSqlOptions.FromEnvironment(loginuUrl, source))
        {
        }

        public LoginuEf6Interceptor(LoginuSqlOptions options, SqlEventSender sender)
        {
            _options = options;
            _sender = sender;
        }

        public SqlEventSender Sender => _sender;

        public void NonQueryExecuting(DbCommand command, DbCommandInterceptionContext<int> interceptionContext) => Begin(interceptionContext);

        public void NonQueryExecuted(DbCommand command, DbCommandInterceptionContext<int> interceptionContext) =>
            End(command, interceptionContext, "NonQuery", interceptionContext.Exception == null ? interceptionContext.Result : (long?)null);

        public void ReaderExecuting(DbCommand command, DbCommandInterceptionContext<DbDataReader> interceptionContext) => Begin(interceptionContext);

        public void ReaderExecuted(DbCommand command, DbCommandInterceptionContext<DbDataReader> interceptionContext)
        {
            // Lignes modifiées par une instruction qui renvoie aussi des lignes (`OUTPUT`) ;
            // `-1` pour un SELECT : inconnu.
            long? rows = null;
            if (interceptionContext.Exception == null && interceptionContext.Result is DbDataReader reader && reader.RecordsAffected >= 0)
            {
                rows = reader.RecordsAffected;
            }
            End(command, interceptionContext, "Reader", rows);
        }

        public void ScalarExecuting(DbCommand command, DbCommandInterceptionContext<object> interceptionContext) => Begin(interceptionContext);

        public void ScalarExecuted(DbCommand command, DbCommandInterceptionContext<object> interceptionContext) =>
            End(command, interceptionContext, "Scalar", null);

        private static void Begin<T>(DbCommandInterceptionContext<T> context) => context.SetUserState(StartKey, new Start());

        private void End<T>(DbCommand command, DbCommandInterceptionContext<T> context, string kind, long? rows)
        {
            var start = context.FindUserState(StartKey) as Start;
            var e = SqlEventFactory.Create(
                command,
                kind,
                start?.Watch.Elapsed ?? TimeSpan.Zero,
                start?.Time ?? DateTimeOffset.UtcNow,
                _options);
            e.Rows = rows >= 0 ? rows : null;
            e.Context = context.DbContexts.FirstOrDefault()?.GetType().Name;
            e.Error = context.Exception?.Message;
            _sender.Enqueue(e);
        }

        public void Dispose() => _sender.Dispose();
    }

    public static class LoginuEntityFramework6
    {
        /// <summary>
        /// Envoie à Loginu les requêtes de tous les DbContext de l'application (à appeler une
        /// fois au démarrage). Renvoie l'intercepteur, à retirer avec `DbInterception.Remove`.
        /// </summary>
        public static LoginuEf6Interceptor Install(LoginuSqlOptions options)
        {
            var interceptor = new LoginuEf6Interceptor(options);
            DbInterception.Add(interceptor);
            return interceptor;
        }
    }
}
