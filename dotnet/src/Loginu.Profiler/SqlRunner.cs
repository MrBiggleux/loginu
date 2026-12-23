using System.Data.Common;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Npgsql;
using NpgsqlTypes;
using Oracle.ManagedDataAccess.Client;

namespace Loginu.Profiler;

/// <summary>Paramètre d'une requête : nom tel qu'écrit dans le SQL (`@p0`, `:id`, `$1`) et valeur.</summary>
internal sealed record SqlParameterValue(string Name, string? Value);

/// <summary>
/// Ce que Loginu demande à `loginu-dotnet sql` (JSON sur l'entrée standard) : la base, la
/// requête et ses paramètres, ou seulement un essai de connexion (`Test`).
/// </summary>
internal sealed class SqlRequest
{
    /// <summary>`sqlserver`, `postgres` ou `oracle`.</summary>
    public required string Provider { get; init; }
    public required string ConnectionString { get; init; }
    /// <summary>Mot de passe gardé à part de la chaîne de connexion (non enregistré par Loginu).</summary>
    public string? Password { get; init; }
    public string Sql { get; init; } = "";
    public IReadOnlyList<SqlParameterValue> Parameters { get; init; } = [];
    public int MaxRows { get; init; } = 500;
    /// <summary>Délai d'exécution, en secondes.</summary>
    public int Timeout { get; init; } = 30;
    /// <summary>Exécute dans une transaction annulée à la fin : rien n'est modifié.</summary>
    public bool Rollback { get; init; } = true;
    public bool Test { get; init; }
    /// <summary>Plan d'exécution plutôt que les lignes : `plan` (estimé) ou `analyze` (réel, la requête est exécutée).</summary>
    public string? Explain { get; init; }

    public static SqlRequest Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        string? Text(string name) =>
            root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        int? Int(string name) =>
            root.TryGetProperty(name, out var value) && value.TryGetInt32(out var n) ? n : null;
        bool? Bool(string name) =>
            root.TryGetProperty(name, out var value) && value.ValueKind is JsonValueKind.True or JsonValueKind.False
                ? value.GetBoolean()
                : null;
        var parameters = new List<SqlParameterValue>();
        if (root.TryGetProperty("parameters", out var list) && list.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in list.EnumerateArray())
            {
                var name = item.TryGetProperty("name", out var n) ? n.GetString() : null;
                var value = item.TryGetProperty("value", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
                if (!string.IsNullOrWhiteSpace(name))
                {
                    parameters.Add(new SqlParameterValue(name.Trim(), value));
                }
            }
        }
        return new SqlRequest
        {
            Provider = Text("provider") ?? throw new ArgumentException("sql : « provider » manquant."),
            ConnectionString = Text("connectionString") ?? throw new ArgumentException("sql : « connectionString » manquante."),
            Password = Text("password"),
            Sql = Text("sql") ?? "",
            Parameters = parameters,
            MaxRows = Math.Clamp(Int("maxRows") ?? 500, 1, 100_000),
            Timeout = Math.Clamp(Int("timeout") ?? 30, 1, 3600),
            Rollback = Bool("rollback") ?? true,
            Test = Bool("test") ?? false,
            Explain = Text("explain") is "plan" or "analyze" ? Text("explain") : null,
        };
    }
}

/// <summary>
/// Exécution d'une requête sur SQL Server, PostgreSQL ou Oracle, avec des pilotes 100 %
/// managés (aucun client à installer). Le résultat est une ligne JSON : jeux de résultats
/// (500 lignes au plus par défaut), lignes modifiées, durée, messages du serveur, ou erreur.
/// </summary>
internal static partial class SqlRunner
{
    /// <summary>Au-delà, une valeur (texte, binaire) est tronquée dans le résultat.</summary>
    private const int MaxValueLength = 10_000;

    public static async Task<string> RunAsync(SqlRequest request, CancellationToken cancel = default)
    {
        var messages = new List<string>();
        try
        {
            await using var connection = Connect(request, messages);
            await connection.OpenAsync(cancel).ConfigureAwait(false);
            if (request.Test)
            {
                return Json(w =>
                {
                    w.WriteString("serverVersion", connection.ServerVersion);
                    w.WriteString("database", connection.Database);
                });
            }
            if (string.IsNullOrWhiteSpace(request.Sql))
            {
                throw new ArgumentException("Requête vide.");
            }
            await using var transaction = request.Rollback
                ? await connection.BeginTransactionAsync(cancel).ConfigureAwait(false)
                : null;
            await using var command = connection.CreateCommand();
            command.CommandText = request.Sql;
            command.CommandTimeout = request.Timeout;
            command.Transaction = transaction;
            if (command is OracleCommand oracle)
            {
                oracle.BindByName = true;
            }
            foreach (var p in request.Parameters)
            {
                command.Parameters.Add(Parameter(request.Provider, command, p));
            }

            if (request.Explain is { } mode)
            {
                var timer = Stopwatch.StartNew();
                var plan = await ExplainAsync(request, connection, transaction, command, mode == "analyze", cancel).ConfigureAwait(false);
                timer.Stop();
                if (transaction is not null)
                {
                    await transaction.RollbackAsync(cancel).ConfigureAwait(false);
                }
                return Json(w =>
                {
                    plan.Write(w);
                    w.WriteNumber("durationMs", Math.Round(timer.Elapsed.TotalMilliseconds, 2));
                    w.WriteBoolean("rolledBack", transaction is not null);
                    WriteMessages(w, messages);
                });
            }

            var watch = Stopwatch.StartNew();
            var results = new List<(List<string> Columns, List<string?[]> Rows, bool Truncated)>();
            int affected;
            await using (var reader = await command.ExecuteReaderAsync(cancel).ConfigureAwait(false))
            {
                do
                {
                    if (reader.FieldCount == 0)
                    {
                        continue;
                    }
                    var columns = Enumerable.Range(0, reader.FieldCount).Select(reader.GetName).ToList();
                    var rows = new List<string?[]>();
                    var truncated = false;
                    while (await reader.ReadAsync(cancel).ConfigureAwait(false))
                    {
                        if (rows.Count >= request.MaxRows)
                        {
                            truncated = true;
                            break;
                        }
                        var row = new string?[reader.FieldCount];
                        for (var i = 0; i < row.Length; i++)
                        {
                            row[i] = reader.IsDBNull(i) ? null : Format(reader.GetValue(i));
                        }
                        rows.Add(row);
                    }
                    results.Add((columns, rows, truncated));
                }
                while (await reader.NextResultAsync(cancel).ConfigureAwait(false));
                await reader.CloseAsync().ConfigureAwait(false);
                affected = reader.RecordsAffected;
            }
            watch.Stop();
            if (transaction is not null)
            {
                await transaction.RollbackAsync(cancel).ConfigureAwait(false);
            }
            return Json(w =>
            {
                w.WriteStartArray("results");
                foreach (var (columns, rows, truncated) in results)
                {
                    w.WriteStartObject();
                    w.WriteStartArray("columns");
                    columns.ForEach(w.WriteStringValue);
                    w.WriteEndArray();
                    w.WriteStartArray("rows");
                    foreach (var row in rows)
                    {
                        w.WriteStartArray();
                        foreach (var value in row)
                        {
                            if (value is null)
                            {
                                w.WriteNullValue();
                            }
                            else
                            {
                                w.WriteStringValue(value);
                            }
                        }
                        w.WriteEndArray();
                    }
                    w.WriteEndArray();
                    w.WriteBoolean("truncated", truncated);
                    w.WriteEndObject();
                }
                w.WriteEndArray();
                w.WriteNumber("recordsAffected", affected);
                w.WriteNumber("durationMs", Math.Round(watch.Elapsed.TotalMilliseconds, 2));
                w.WriteBoolean("rolledBack", transaction is not null);
                WriteMessages(w, messages);
            });
        }
        catch (Exception e) when (e is DbException or ArgumentException or InvalidOperationException or TimeoutException or NotSupportedException or FormatException or KeyNotFoundException)
        {
            return Json(w =>
            {
                w.WriteString("error", e.Message);
                WriteMessages(w, messages);
            });
        }
    }

    /// <summary>
    /// Plan d'exécution de la requête (`analyze` : plan réel, la requête est exécutée — dans
    /// la transaction annulée si `rollback`). PostgreSQL : EXPLAIN (FORMAT JSON) ; SQL
    /// Server : SHOWPLAN_XML ou STATISTICS XML ; Oracle : EXPLAIN PLAN et DBMS_XPLAN.
    /// </summary>
    private static async Task<ExecutionPlan> ExplainAsync(
        SqlRequest request,
        DbConnection connection,
        DbTransaction? transaction,
        DbCommand command,
        bool analyze,
        CancellationToken cancel)
    {
        var sql = request.Sql.Trim().TrimEnd(';');
        switch (request.Provider)
        {
            case "postgres":
            {
                command.CommandText = $"EXPLAIN (FORMAT JSON, VERBOSE{(analyze ? ", ANALYZE, BUFFERS" : "")}) {sql}";
                var json = Convert.ToString(await command.ExecuteScalarAsync(cancel).ConfigureAwait(false), CultureInfo.InvariantCulture) ?? "[]";
                return SqlExplain.ParsePostgres(json);
            }
            case "sqlserver":
            {
                var option = analyze ? "STATISTICS XML" : "SHOWPLAN_XML";
                await ExecuteAsync(connection, transaction, $"SET {option} ON", cancel).ConfigureAwait(false);
                var plans = new List<string>();
                try
                {
                    await using var reader = await command.ExecuteReaderAsync(cancel).ConfigureAwait(false);
                    do
                    {
                        // Plan réel : un jeu de résultats de plus, après ceux de la requête.
                        var isPlan = reader.FieldCount == 1 && reader.GetName(0).Contains("Showplan", StringComparison.OrdinalIgnoreCase);
                        while (await reader.ReadAsync(cancel).ConfigureAwait(false))
                        {
                            if ((isPlan || !analyze) && !reader.IsDBNull(0))
                            {
                                plans.Add(reader.GetString(0));
                            }
                        }
                    }
                    while (await reader.NextResultAsync(cancel).ConfigureAwait(false));
                }
                finally
                {
                    await ExecuteAsync(connection, transaction, $"SET {option} OFF", CancellationToken.None).ConfigureAwait(false);
                }
                return Merge(plans.Select(SqlExplain.ParseSqlServer), plans);
            }
            case "oracle":
            {
                var id = "loginu" + Guid.NewGuid().ToString("N")[..12];
                // Les variables de liaison ne sont pas liées par EXPLAIN PLAN (types inconnus).
                command.Parameters.Clear();
                command.CommandText = $"EXPLAIN PLAN SET STATEMENT_ID = '{id}' FOR {sql}";
                await command.ExecuteNonQueryAsync(cancel).ConfigureAwait(false);
                var rows = new List<SqlExplain.OracleRow>();
                await using (var select = connection.CreateCommand())
                {
                    select.Transaction = transaction;
                    select.CommandText = "SELECT id, parent_id, operation, options, object_owner, object_name, cost, cardinality, bytes, access_predicates, filter_predicates FROM plan_table WHERE statement_id = '" + id + "' ORDER BY id";
                    await using var reader = await select.ExecuteReaderAsync(cancel).ConfigureAwait(false);
                    while (await reader.ReadAsync(cancel).ConfigureAwait(false))
                    {
                        string Str(int i) => reader.IsDBNull(i) ? "" : Convert.ToString(reader.GetValue(i), CultureInfo.InvariantCulture) ?? "";
                        double? Num(int i) => reader.IsDBNull(i) ? null : Convert.ToDouble(reader.GetValue(i), CultureInfo.InvariantCulture);
                        var owner = Str(4);
                        var name = Str(5);
                        rows.Add(new SqlExplain.OracleRow(
                            (int)(Num(0) ?? 0),
                            Num(1) is double parent ? (int)parent : null,
                            Str(2),
                            Str(3),
                            owner.Length > 0 && name.Length > 0 ? $"{owner}.{name}" : name,
                            Num(6),
                            Num(7),
                            Num(8),
                            Str(9),
                            Str(10)));
                    }
                }
                var text = await LinesAsync(connection, transaction, $"SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY('PLAN_TABLE', '{id}', 'TYPICAL'))", cancel).ConfigureAwait(false);
                if (analyze)
                {
                    // Plan réel : la requête est exécutée avec ses statistiques, puis lue dans le
                    // curseur (droits de lecture sur V$SQL_PLAN nécessaires).
                    command.CommandText = GatherStatistics(sql);
                    foreach (var p in request.Parameters)
                    {
                        command.Parameters.Add(Parameter(request.Provider, command, p));
                    }
                    await using (var reader = await command.ExecuteReaderAsync(cancel).ConfigureAwait(false))
                    {
                        while (await reader.ReadAsync(cancel).ConfigureAwait(false))
                        {
                        }
                    }
                    text = await LinesAsync(connection, transaction, "SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY_CURSOR(NULL, NULL, 'ALLSTATS LAST'))", cancel).ConfigureAwait(false);
                }
                return SqlExplain.BuildOracle(rows, text);
            }
            default:
                throw new ArgumentException($"Base inconnue : {request.Provider}.");
        }
    }

    /// <summary>Ajoute le hint `gather_plan_statistics` après le premier mot de la requête.</summary>
    internal static string GatherStatistics(string sql)
    {
        var match = StatementStart().Match(sql);
        return match.Success ? sql.Insert(match.Index + match.Length, " /*+ gather_plan_statistics */") : sql;
    }

    [GeneratedRegex(@"^\s*(select|insert|update|delete|merge)\b", RegexOptions.IgnoreCase)]
    private static partial Regex StatementStart();

    /// <summary>Plans de plusieurs instructions (SQL Server) réunis, chacun sous sa racine.</summary>
    private static ExecutionPlan Merge(IEnumerable<ExecutionPlan> plans, List<string> raws)
    {
        var merged = new ExecutionPlan { RawFormat = "xml", Raw = string.Join("\n", raws) };
        foreach (var plan in plans)
        {
            var offset = merged.Nodes.Count;
            foreach (var n in plan.Nodes)
            {
                var copy = new PlanNode
                {
                    Id = n.Id + offset,
                    Parent = n.Parent + offset,
                    Operation = n.Operation,
                    Object = n.Object,
                    Detail = n.Detail,
                    EstimatedRows = n.EstimatedRows,
                    ActualRows = n.ActualRows,
                    Cost = n.Cost,
                    ActualMs = n.ActualMs,
                    Loops = n.Loops,
                };
                copy.Warnings.AddRange(n.Warnings);
                foreach (var (k, v) in n.Extra)
                {
                    copy.Extra[k] = v;
                }
                merged.Nodes.Add(copy);
            }
            merged.Warnings.AddRange(plan.Warnings);
            if (plan.ExecutionMs is double ms)
            {
                merged.ExecutionMs = (merged.ExecutionMs ?? 0) + ms;
            }
        }
        return merged;
    }

    private static async Task ExecuteAsync(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancel)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(cancel).ConfigureAwait(false);
    }

    private static async Task<string> LinesAsync(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancel)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        var lines = new List<string>();
        await using var reader = await command.ExecuteReaderAsync(cancel).ConfigureAwait(false);
        while (await reader.ReadAsync(cancel).ConfigureAwait(false))
        {
            lines.Add(reader.IsDBNull(0) ? "" : reader.GetString(0));
        }
        return string.Join("\n", lines);
    }

    /// <summary>Connexion selon la base, mot de passe ajouté à la chaîne ; messages du serveur (PRINT, NOTICE) gardés.</summary>
    internal static DbConnection Connect(SqlRequest request, List<string> messages)
    {
        switch (request.Provider)
        {
            case "sqlserver":
            {
                var builder = new SqlConnectionStringBuilder(request.ConnectionString);
                if (!string.IsNullOrEmpty(request.Password))
                {
                    builder.Password = request.Password;
                }
                // Vecteurs en texte JSON : le résultat est du texte, et les types natifs de
                // SqlClient (`SqlVector<T>`) n'ont pas de représentation lisible.
                builder.VectorTypeSupport = SqlVectorTypeSupport.Off;
                var connection = new SqlConnection(builder.ConnectionString);
                connection.InfoMessage += (_, e) => messages.Add(e.Message);
                return connection;
            }
            case "postgres":
            {
                var builder = new NpgsqlConnectionStringBuilder(request.ConnectionString);
                if (!string.IsNullOrEmpty(request.Password))
                {
                    builder.Password = request.Password;
                }
                var connection = new NpgsqlConnection(builder.ConnectionString);
                connection.Notice += (_, e) => messages.Add($"{e.Notice.Severity}: {e.Notice.MessageText}");
                return connection;
            }
            case "oracle":
            {
                var builder = new OracleConnectionStringBuilder(request.ConnectionString);
                if (!string.IsNullOrEmpty(request.Password))
                {
                    builder.Password = request.Password;
                }
                var connection = new OracleConnection(builder.ConnectionString);
                connection.InfoMessage += (_, e) => messages.Add(e.Message);
                return connection;
            }
            default:
                throw new ArgumentException($"Base inconnue : {request.Provider} (sqlserver, postgres ou oracle).");
        }
    }

    /// <summary>
    /// Paramètre nommé comme l'attend chaque pilote. Les valeurs viennent d'un log (du texte) :
    /// PostgreSQL déduit leur type de la requête (type « unknown »), SQL Server convertit le
    /// texte selon la colonne comparée ; Oracle reçoit les dates ISO en dates (sinon il
    /// dépendrait de NLS_DATE_FORMAT). `NULL` (ou une valeur absente) : valeur nulle.
    /// </summary>
    internal static DbParameter Parameter(string provider, DbCommand command, SqlParameterValue p)
    {
        var parameter = command.CreateParameter();
        var bare = p.Name.TrimStart('@', ':', '?');
        var isNull = p.Value is null || p.Value.Equals("NULL", StringComparison.OrdinalIgnoreCase);
        switch (provider)
        {
            case "postgres":
                // `$1` : paramètre positionnel, sans nom.
                parameter.ParameterName = bare.StartsWith('$') ? "" : bare;
                if (parameter is NpgsqlParameter npgsql && !isNull)
                {
                    npgsql.NpgsqlDbType = NpgsqlDbType.Unknown;
                }
                parameter.Value = isNull ? DBNull.Value : p.Value;
                break;
            case "oracle":
                parameter.ParameterName = bare;
                parameter.Value = isNull ? DBNull.Value : IsoDate(p.Value!) ?? (object)p.Value!;
                break;
            default:
                parameter.ParameterName = "@" + bare;
                parameter.Value = isNull ? DBNull.Value : p.Value;
                break;
        }
        return parameter;
    }

    private static DateTime? IsoDate(string value) =>
        IsoDatePattern().IsMatch(value.Trim())
        && DateTime.TryParse(value.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var date)
            ? date
            : null;

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$")]
    private static partial Regex IsoDatePattern();

    /// <summary>Valeur lisible et stable : dates ISO, nombres invariants, binaire en hexadécimal.</summary>
    internal static string Format(object value)
    {
        var text = value switch
        {
            DateTime d => d.ToString(d.TimeOfDay == TimeSpan.Zero ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm:ss.FFFFFFF", CultureInfo.InvariantCulture),
            DateTimeOffset d => d.ToString("yyyy-MM-dd HH:mm:ss.FFFFFFFzzz", CultureInfo.InvariantCulture),
            bool b => b ? "true" : "false",
            byte[] bytes => "0x" + Convert.ToHexString(bytes, 0, Math.Min(bytes.Length, 512)) + (bytes.Length > 512 ? "…" : ""),
            IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString() ?? "",
        };
        return text.Length > MaxValueLength ? string.Concat(text.AsSpan(0, MaxValueLength), "…") : text;
    }

    private static void WriteMessages(Utf8JsonWriter w, List<string> messages)
    {
        if (messages.Count == 0)
        {
            return;
        }
        w.WriteStartArray("messages");
        messages.ForEach(w.WriteStringValue);
        w.WriteEndArray();
    }

    private static string Json(Action<Utf8JsonWriter> write)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            write(writer);
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }
}
