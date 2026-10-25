using System;
using System.Globalization;
using System.Text;

namespace Loginu.Sql
{
    /// <summary>
    /// Une requête en ligne JSON pour Loginu. Les noms des champs sont ceux qu'affiche déjà
    /// Loginu pour les spans OpenTelemetry : `duration` (barre et règle « lents »),
    /// `operation` = `db` (couleur SQL), `traceId` / `spanId` (corrélation avec la trace et
    /// les logs) ; le message est la requête SQL, colorée dans le panneau Détail.
    /// </summary>
    public static class SqlEventJson
    {
        public static string Write(SqlEvent e, LoginuSqlOptions options)
        {
            if (e == null)
            {
                throw new ArgumentNullException(nameof(e));
            }
            if (options == null)
            {
                throw new ArgumentNullException(nameof(options));
            }
            var json = new JsonLine();
            json.String("timestamp", e.Timestamp.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture));
            json.String("level", e.Error != null ? "ERROR" : e.DurationMs >= options.SlowQueryThreshold.TotalMilliseconds ? "WARN" : "INFO");
            json.String("logger", e.Context ?? "SQL");
            json.String("message", e.Sql);
            json.String("type", "sql");
            json.String("operation", "db");
            json.Number("duration", Math.Round(e.DurationMs, 3));
            if (e.Rows is long rows)
            {
                json.Number("rows", rows);
            }
            json.String("kind", e.Kind);
            json.Optional("context", e.Context);
            json.Optional("database", e.Database);
            json.Optional("dataSource", e.DataSource);
            json.Optional("commandSource", e.CommandSource);
            json.Optional("error", e.Error);
            json.Optional("traceId", e.TraceId);
            json.Optional("spanId", e.SpanId);
            json.String("thread", e.ThreadId.ToString(CultureInfo.InvariantCulture));
            if (e.Parameters.Count > 0)
            {
                // Objet imbriqué : Loginu en fait des colonnes `parameters:@id`.
                json.BeginObject("parameters");
                foreach (var p in e.Parameters)
                {
                    json.String(p.Key, p.Value);
                }
                json.EndObject();
            }
            return json.ToString();
        }
    }

    /// <summary>
    /// Objet JSON sur une ligne, écrit à la main : Loginu.Sql n'a aucune dépendance (pas de
    /// System.Text.Json à déployer à côté d'une application .NET Framework).
    /// </summary>
    internal sealed class JsonLine
    {
        private readonly StringBuilder _text = new StringBuilder("{");
        private bool _first = true;

        public void String(string name, string value)
        {
            Name(name);
            Quote(value);
        }

        public void Optional(string name, string? value)
        {
            if (!string.IsNullOrEmpty(value))
            {
                String(name, value!);
            }
        }

        public void Number(string name, double value)
        {
            Name(name);
            _text.Append(double.IsNaN(value) || double.IsInfinity(value) ? "0" : value.ToString("R", CultureInfo.InvariantCulture));
        }

        public void Number(string name, long value)
        {
            Name(name);
            _text.Append(value.ToString(CultureInfo.InvariantCulture));
        }

        public void BeginObject(string name)
        {
            Name(name);
            _text.Append('{');
            _first = true;
        }

        public void EndObject()
        {
            _text.Append('}');
            _first = false;
        }

        public override string ToString() => _text.ToString() + "}";

        private void Name(string name)
        {
            if (!_first)
            {
                _text.Append(',');
            }
            _first = false;
            Quote(name);
            _text.Append(':');
        }

        /// <summary>Chaîne JSON (RFC 8259) : guillemets, barres obliques inverses et caractères de contrôle échappés.</summary>
        private void Quote(string value)
        {
            _text.Append('"');
            foreach (var c in value)
            {
                switch (c)
                {
                    case '"':
                        _text.Append("\\\"");
                        break;
                    case '\\':
                        _text.Append("\\\\");
                        break;
                    case '\n':
                        _text.Append("\\n");
                        break;
                    case '\r':
                        _text.Append("\\r");
                        break;
                    case '\t':
                        _text.Append("\\t");
                        break;
                    default:
                        if (c < ' ' || c == '\u2028' || c == '\u2029')
                        {
                            _text.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            _text.Append(c);
                        }
                        break;
                }
            }
            _text.Append('"');
        }
    }
}
