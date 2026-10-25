using System;
using System.Collections.Generic;

namespace Loginu.Sql
{
    /// <summary>Une requête exécutée sur la base, telle qu'envoyée à Loginu.</summary>
    public sealed class SqlEvent
    {
        public DateTimeOffset Timestamp { get; set; }

        public string Sql { get; set; } = "";

        /// <summary>Paramètres, valeurs masquées selon <see cref="LoginuSqlOptions.SensitiveParameters"/>.</summary>
        public IList<KeyValuePair<string, string>> Parameters { get; } = new List<KeyValuePair<string, string>>();

        public double DurationMs { get; set; }

        /// <summary>Lignes lues ou modifiées (`null` : inconnu).</summary>
        public long? Rows { get; set; }

        /// <summary>Exécution : `Reader`, `NonQuery` ou `Scalar`.</summary>
        public string Kind { get; set; } = "";

        /// <summary>Type du DbContext.</summary>
        public string? Context { get; set; }

        public string? Database { get; set; }

        public string? DataSource { get; set; }

        /// <summary>Origine EF Core : requête LINQ, SaveChanges, migrations…</summary>
        public string? CommandSource { get; set; }

        public string? Error { get; set; }

        /// <summary>Activité en cours (OpenTelemetry) : relie la requête à la trace et aux logs.</summary>
        public string? TraceId { get; set; }

        public string? SpanId { get; set; }

        public int ThreadId { get; set; }
    }
}
