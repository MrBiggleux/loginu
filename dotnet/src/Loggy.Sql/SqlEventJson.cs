using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;

namespace Loggy.Sql
{
    /// <summary>
    /// Une requête en ligne JSON pour Loggy. Les noms des champs sont ceux qu'affiche déjà
    /// Loggy pour les spans OpenTelemetry : `duration` (barre et règle « lents »),
    /// `operation` = `db` (couleur SQL), `traceId` / `spanId` (corrélation avec la trace et
    /// les logs) ; le message est la requête SQL, colorée dans le panneau Détail.
    /// </summary>
    public static class SqlEventJson
    {
        public static string Write(SqlEvent e, LoggySqlOptions options)
        {
            using var buffer = new MemoryStream();
            using (var json = new Utf8JsonWriter(buffer))
            {
                json.WriteStartObject();
                json.WriteString("timestamp", e.Timestamp.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture));
                json.WriteString("level", e.Error != null ? "ERROR" : e.DurationMs >= options.SlowQueryThreshold.TotalMilliseconds ? "WARN" : "INFO");
                json.WriteString("logger", e.Context ?? "SQL");
                json.WriteString("message", e.Sql);
                json.WriteString("type", "sql");
                json.WriteString("operation", "db");
                json.WriteNumber("duration", System.Math.Round(e.DurationMs, 3));
                if (e.Rows is long rows)
                {
                    json.WriteNumber("rows", rows);
                }
                json.WriteString("kind", e.Kind);
                WriteOptional(json, "context", e.Context);
                WriteOptional(json, "database", e.Database);
                WriteOptional(json, "dataSource", e.DataSource);
                WriteOptional(json, "commandSource", e.CommandSource);
                WriteOptional(json, "error", e.Error);
                WriteOptional(json, "traceId", e.TraceId);
                WriteOptional(json, "spanId", e.SpanId);
                json.WriteString("thread", e.ThreadId.ToString(CultureInfo.InvariantCulture));
                if (e.Parameters.Count > 0)
                {
                    // Objet imbriqué : Loggy en fait des colonnes `parameters:@id`.
                    json.WriteStartObject("parameters");
                    foreach (var p in e.Parameters)
                    {
                        json.WriteString(p.Key, p.Value);
                    }
                    json.WriteEndObject();
                }
                json.WriteEndObject();
            }
            return Encoding.UTF8.GetString(buffer.ToArray());
        }

        private static void WriteOptional(Utf8JsonWriter json, string name, string? value)
        {
            if (!string.IsNullOrEmpty(value))
            {
                json.WriteString(name, value);
            }
        }
    }
}
