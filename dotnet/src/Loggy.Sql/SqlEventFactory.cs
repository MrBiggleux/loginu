using System;
using System.Collections.Generic;
using System.Data;
using System.Data.Common;
using System.Diagnostics;
using System.Globalization;
using System.Threading;

namespace Loggy.Sql
{
    /// <summary>Construit un <see cref="SqlEvent"/> à partir d'une commande ADO.NET exécutée.</summary>
    public static class SqlEventFactory
    {
        public const string Masked = "***";

        public static SqlEvent Create(
            DbCommand command,
            string kind,
            TimeSpan duration,
            DateTimeOffset start,
            LoggySqlOptions options)
        {
            var sql = command.CommandText ?? "";
            if (sql.Length > options.MaxSqlLength)
            {
                sql = sql.Substring(0, options.MaxSqlLength) + "…";
            }
            var e = new SqlEvent
            {
                Timestamp = start,
                Sql = command.CommandType == CommandType.StoredProcedure ? "EXEC " + sql : sql,
                DurationMs = duration.TotalMilliseconds,
                Kind = kind,
                ThreadId = Environment.CurrentManagedThreadId,
            };
            try
            {
                e.Database = command.Connection?.Database;
                e.DataSource = command.Connection?.DataSource;
            }
            catch (InvalidOperationException)
            {
                // Connexion déjà fermée ou disposée : sans base.
            }
            foreach (DbParameter parameter in command.Parameters)
            {
                e.Parameters.Add(new KeyValuePair<string, string>(parameter.ParameterName, ValueOf(parameter, options)));
            }
            var activity = Activity.Current;
            if (activity != null && activity.IdFormat == ActivityIdFormat.W3C)
            {
                e.TraceId = activity.TraceId.ToHexString();
                e.SpanId = activity.SpanId.ToHexString();
            }
            else if (Trace.CorrelationManager.ActivityId != Guid.Empty)
            {
                // .NET Framework : l'identifiant d'activité de la requête (ETW, WCF, ASP.NET).
                e.TraceId = Trace.CorrelationManager.ActivityId.ToString("N");
            }
            return e;
        }

        /// <summary>Valeur affichée d'un paramètre : masquée si son nom est sensible, tronquée sinon.</summary>
        public static string ValueOf(DbParameter parameter, LoggySqlOptions options)
        {
            if (!options.IncludeParameterValues || options.SensitiveParameters.IsMatch(parameter.ParameterName ?? ""))
            {
                return Masked;
            }
            var value = parameter.Value;
            string text;
            switch (value)
            {
                case null:
                case DBNull _:
                    text = "NULL";
                    break;
                case byte[] bytes:
                    text = $"<{bytes.Length.ToString(CultureInfo.InvariantCulture)} octets>";
                    break;
                case DateTime date:
                    text = date.ToString("o", CultureInfo.InvariantCulture);
                    break;
                case DateTimeOffset date:
                    text = date.ToString("o", CultureInfo.InvariantCulture);
                    break;
                case IFormattable formattable:
                    text = formattable.ToString(null, CultureInfo.InvariantCulture);
                    break;
                default:
                    text = value.ToString() ?? "";
                    break;
            }
            return text.Length > options.MaxParameterLength ? text.Substring(0, options.MaxParameterLength) + "…" : text;
        }
    }
}
