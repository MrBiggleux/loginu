using System;
using System.Globalization;
using System.Text.RegularExpressions;

namespace Loggy.Sql
{
    /// <summary>Où et comment envoyer les requêtes SQL à Loginu.</summary>
    public sealed class LoggySqlOptions
    {
        /// <summary>
        /// Réception HTTP de Loginu (application de bureau ou loggy-server), par exemple
        /// `http://localhost:5341`. Sans adresse ni fichier, rien n'est envoyé.
        /// </summary>
        public Uri? LoggyUrl { get; set; }

        /// <summary>Jeton d'un loggy-server protégé.</summary>
        public string? Token { get; set; }

        /// <summary>Nom du flux dans Loginu (défaut : `sql-` suivi du nom du programme).</summary>
        public string? Source { get; set; }

        /// <summary>Fichier JSON lignes, à ouvrir dans Loginu (en plus ou à la place du HTTP).</summary>
        public string? FilePath { get; set; }

        /// <summary>Au-delà, la requête est envoyée en avertissement (`WARN`). Défaut : 500 ms.</summary>
        public TimeSpan SlowQueryThreshold { get; set; } = TimeSpan.FromMilliseconds(500);

        /// <summary>Envoie les valeurs des paramètres (sauf les sensibles, masquées). Défaut : oui.</summary>
        public bool IncludeParameterValues { get; set; } = true;

        /// <summary>Paramètres dont la valeur est masquée (`***`), d'après leur nom.</summary>
        public Regex SensitiveParameters { get; set; } =
            new Regex("pass|pwd|secret|token|key|credential|card|iban|ssn", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        /// <summary>Longueur maximale d'une valeur de paramètre envoyée.</summary>
        public int MaxParameterLength { get; set; } = 200;

        /// <summary>Longueur maximale du texte SQL envoyé.</summary>
        public int MaxSqlLength { get; set; } = 20_000;

        /// <summary>Évènements en attente au plus : au-delà, les plus anciens sont abandonnés (l'application n'est jamais ralentie).</summary>
        public int QueueCapacity { get; set; } = 10_000;

        /// <summary>Intervalle d'envoi des évènements en attente.</summary>
        public TimeSpan FlushInterval { get; set; } = TimeSpan.FromSeconds(1);

        /// <summary>Filtre : `false` ignore la requête (par exemple les requêtes de santé).</summary>
        public Func<SqlEvent, bool>? Filter { get; set; }

        /// <summary>Adresse par défaut : la réception HTTP de l'application de bureau.</summary>
        public static readonly Uri DefaultLoggyUrl = new Uri("http://localhost:5341");

        /// <summary>
        /// Options lues dans les variables d'environnement, pour un branchement sans code
        /// (startup hook lancé par `loggy-dotnet run`, intercepteur EF6 déclaré dans le .config) :
        /// `LOGGY_URL` (défaut http://localhost:5341 ; `off` : pas d'envoi HTTP), `LOGGY_TOKEN`,
        /// `LOGGY_SOURCE`, `LOGGY_FILE`, `LOGGY_SLOW_MS`, `LOGGY_SQL_VALUES` (`false` : valeurs
        /// des paramètres masquées).
        /// </summary>
        public static LoggySqlOptions FromEnvironment(string? loggyUrl = null, string? source = null)
        {
            string? Env(string name)
            {
                var value = Environment.GetEnvironmentVariable(name);
                return string.IsNullOrWhiteSpace(value) ? null : value!.Trim();
            }
            var url = string.IsNullOrWhiteSpace(loggyUrl) ? Env("LOGGY_URL") : loggyUrl!.Trim();
            var options = new LoggySqlOptions
            {
                Token = Env("LOGGY_TOKEN"),
                Source = string.IsNullOrWhiteSpace(source) ? Env("LOGGY_SOURCE") : source,
                FilePath = Env("LOGGY_FILE"),
            };
            if (url == null)
            {
                options.LoggyUrl = DefaultLoggyUrl;
            }
            else if (!string.Equals(url, "off", StringComparison.OrdinalIgnoreCase))
            {
                options.LoggyUrl = new Uri(url, UriKind.Absolute);
            }
            if (Env("LOGGY_SLOW_MS") is string slow && double.TryParse(slow, NumberStyles.Float, CultureInfo.InvariantCulture, out var ms) && ms > 0)
            {
                options.SlowQueryThreshold = TimeSpan.FromMilliseconds(ms);
            }
            if (Env("LOGGY_SQL_VALUES") is string values)
            {
                options.IncludeParameterValues = !(values == "0" || string.Equals(values, "false", StringComparison.OrdinalIgnoreCase));
            }
            return options;
        }

        /// <summary>Nom du flux effectif : <see cref="Source"/>, ou `sql-` suivi du nom du programme.</summary>
        public string SourceName => string.IsNullOrWhiteSpace(Source)
            ? "sql-" + (System.Reflection.Assembly.GetEntryAssembly()?.GetName().Name ?? "app")
            : Source!;
    }
}
