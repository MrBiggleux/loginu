using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Data.Common;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;
using Loginu.Sql;

namespace Loginu.StartupHook
{
    /// <summary>
    /// Requêtes SQL d'EF Core lues sur son DiagnosticListener (`Microsoft.EntityFrameworkCore`),
    /// sans intercepteur à ajouter ni référence à EF Core : les données des évènements sont
    /// lues par réflexion, ce qui vaut pour toutes les versions d'EF Core (3.1 à 10). EF6 sous
    /// .NET : l'intercepteur de Loginu.EntityFramework6 est installé au chargement d'EF6.
    /// </summary>
    internal static class SqlCapture
    {
        public const string EfCoreListener = "Microsoft.EntityFrameworkCore";
        private const string CommandExecuted = "Microsoft.EntityFrameworkCore.Database.Command.CommandExecuted";
        private const string CommandError = "Microsoft.EntityFrameworkCore.Database.Command.CommandError";
        private const string ReaderDisposing = "Microsoft.EntityFrameworkCore.Database.Command.DataReaderDisposing";

        /// <summary>Options des variables d'environnement (`LOGINU_URL`…), posées par `loginu-dotnet run`.</summary>
        public static void Start()
        {
            var options = LoginuSqlOptions.FromEnvironment();
            if (options.LoginuUrl == null && options.FilePath == null)
            {
                return;
            }
            Start(options, () => new SqlEventSender(options));
            WatchEntityFramework6(options);
        }

        /// <summary>
        /// Écoute EF Core. La file d'envoi n'est créée qu'à la première requête : le hook est
        /// aussi chargé par les outils lancés avec l'application (`dotnet run`, MSBuild), qui
        /// n'en ont pas besoin.
        /// </summary>
        public static IDisposable Start(LoginuSqlOptions options, Func<SqlEventSender> sender)
        {
            var observer = new EfCoreObserver(options, new Lazy<SqlEventSender>(sender, LazyThreadSafetyMode.ExecutionAndPublication));
            return DiagnosticListener.AllListeners.Subscribe(new ListenerObserver(observer));
        }

        /// <summary>EF6 sous .NET : intercepteur installé dès que l'application charge EntityFramework.</summary>
        private static void WatchEntityFramework6(LoginuSqlOptions options)
        {
            void OnLoad(object? sender, AssemblyLoadEventArgs args)
            {
                if (args.LoadedAssembly.GetName().Name != "EntityFramework")
                {
                    return;
                }
                AppDomain.CurrentDomain.AssemblyLoad -= OnLoad;
                try
                {
                    var folder = Path.GetDirectoryName(typeof(SqlCapture).Assembly.Location)!;
                    var ef6 = Assembly.LoadFrom(Path.Combine(folder, "Loginu.EntityFramework6.dll"));
                    ef6.GetType("Loginu.EntityFramework6.LoginuEntityFramework6", throwOnError: true)!
                        .GetMethod("Install")!
                        .Invoke(null, new object[] { options });
                }
                catch (Exception e) when (e is IOException || e is TargetInvocationException || e is TypeLoadException || e is BadImageFormatException)
                {
                    Console.Error.WriteLine($"[loginu] Capture EF6 désactivée : {e.Message}");
                }
            }
            AppDomain.CurrentDomain.AssemblyLoad += OnLoad;
        }

        private sealed class ListenerObserver : IObserver<DiagnosticListener>
        {
            private readonly EfCoreObserver _observer;

            public ListenerObserver(EfCoreObserver observer) => _observer = observer;

            public void OnNext(DiagnosticListener value)
            {
                if (value.Name == EfCoreListener)
                {
                    value.Subscribe(_observer, name => name == CommandExecuted || name == CommandError || name == ReaderDisposing);
                }
            }

            public void OnError(Exception error)
            {
            }

            public void OnCompleted()
            {
            }
        }

        private sealed class EfCoreObserver : IObserver<KeyValuePair<string, object?>>
        {
            private readonly LoginuSqlOptions _options;
            private readonly Lazy<SqlEventSender> _sender;
            /// <summary>Lectures en cours : origine de la commande, gardée jusqu'à la fermeture du lecteur.</summary>
            private readonly ConditionalWeakTable<DbCommand, string> _readers = new ConditionalWeakTable<DbCommand, string>();

            public EfCoreObserver(LoginuSqlOptions options, Lazy<SqlEventSender> sender)
            {
                _options = options;
                _sender = sender;
            }

            public void OnNext(KeyValuePair<string, object?> value)
            {
                try
                {
                    Handle(value.Key, value.Value);
                }
                catch (Exception e) when (e is InvalidOperationException || e is TargetException || e is ArgumentException || e is NotSupportedException)
                {
                    // Une requête mal lue ne doit jamais gêner l'application.
                }
            }

            private void Handle(string name, object? data)
            {
                if (data == null || !(Payload.Get(data, "Command") is DbCommand command))
                {
                    return;
                }
                var kind = Kind(data);
                switch (name)
                {
                    case CommandExecuted when kind == "Reader":
                        // Envoyée à la fermeture du lecteur, avec les lignes lues.
                        _readers.Remove(command);
                        _readers.Add(command, Payload.Get(data, "CommandSource")?.ToString() ?? "");
                        return;
                    case CommandExecuted:
                        Send(command, data, kind, kind == "NonQuery" && Payload.Get(data, "Result") is int rows && rows >= 0 ? rows : (long?)null, null, null);
                        return;
                    case ReaderDisposing:
                        _readers.TryGetValue(command, out var source);
                        _readers.Remove(command);
                        Send(command, data, "Reader", RowsRead(data, string.IsNullOrEmpty(source) ? Payload.Get(data, "CommandSource")?.ToString() : source), source, null);
                        return;
                    case CommandError:
                        _readers.Remove(command);
                        Send(command, data, kind, null, null, (Payload.Get(data, "Exception") as Exception)?.Message ?? "Erreur");
                        return;
                }
            }

            private void Send(DbCommand command, object data, string kind, long? rows, string? source, string? error)
            {
                var e = SqlEventFactory.Create(
                    command,
                    kind,
                    Payload.Get(data, "Duration") is TimeSpan duration ? duration : TimeSpan.Zero,
                    Payload.Get(data, "StartTime") is DateTimeOffset start ? start : DateTimeOffset.UtcNow,
                    _options);
                e.Rows = rows;
                e.Error = error;
                e.CommandSource = string.IsNullOrEmpty(source) ? Payload.Get(data, "CommandSource")?.ToString() : source;
                e.Context = Payload.Get(data, "Context")?.GetType().Name;
                _sender.Value.Enqueue(e);
            }

            public void OnError(Exception error)
            {
            }

            public void OnCompleted()
            {
            }
        }

        /// <summary>
        /// Lignes lues : EF Core compte les appels à `Read`. Une requête est lue jusqu'à la fin
        /// (même `First`, avec `LIMIT 1`), y compris le dernier appel, qui échoue ; `SaveChanges`
        /// lit seulement les valeurs générées attendues (`RETURNING`), sans ce dernier appel. Le
        /// lecteur est déjà fermé à cet instant (`HasRows` n'est plus fiable).
        /// </summary>
        internal static long? RowsRead(object data, string? source) =>
            Payload.Get(data, "ReadCount") is int reads
                ? source == "SaveChanges" ? reads : Math.Max(0, reads - 1)
                : (long?)null;

        /// <summary>`ExecuteReader` (EF Core) → `Reader`, comme l'intercepteur et EF6.</summary>
        internal static string Kind(object data)
        {
            var method = Payload.Get(data, "ExecuteMethod")?.ToString() ?? "ExecuteReader";
            return method.StartsWith("Execute", StringComparison.Ordinal) ? method.Substring("Execute".Length) : method;
        }
    }

    /// <summary>Propriétés des données d'évènements d'EF Core, lues par réflexion (une recherche par type).</summary>
    internal static class Payload
    {
        private static readonly ConcurrentDictionary<string, PropertyInfo?> Properties = new ConcurrentDictionary<string, PropertyInfo?>();

        public static object? Get(object data, string name)
        {
            var type = data.GetType();
            var property = Properties.GetOrAdd(type.FullName + "|" + name, _ => type.GetProperty(name, BindingFlags.Public | BindingFlags.Instance));
            return property?.GetValue(data);
        }
    }
}
