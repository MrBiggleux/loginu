using System.Globalization;
using System.Text.Json;
using System.Xml.Linq;

namespace Loginu.Profiler;

/// <summary>
/// Un nœud du plan d'exécution, commun aux trois bases. Les coûts et les temps sont
/// cumulés (le nœud et ses enfants), comme les bases les donnent ; l'interface en déduit
/// la part propre de chaque nœud.
/// </summary>
internal sealed class PlanNode
{
    public int Id { get; init; }
    public int? Parent { get; init; }
    /// <summary>Opération : « Hash Join », « Index Seek », « TABLE ACCESS FULL »…</summary>
    public required string Operation { get; init; }
    /// <summary>Table ou index concerné.</summary>
    public string Object { get; init; } = "";
    /// <summary>Conditions (filtre, jointure, recherche, tri), une par ligne.</summary>
    public string Detail { get; init; } = "";
    public double? EstimatedRows { get; init; }
    public double? ActualRows { get; init; }
    public double? Cost { get; init; }
    /// <summary>Temps réel cumulé (ms), plan réel seulement.</summary>
    public double? ActualMs { get; init; }
    public double? Loops { get; init; }
    /// <summary>Alertes de la base (conversion implicite, débordement sur disque…).</summary>
    public List<string> Warnings { get; } = [];
    /// <summary>Autres propriétés lisibles (blocs lus, mémoire…).</summary>
    public Dictionary<string, string> Extra { get; } = new(StringComparer.Ordinal);
}

/// <summary>Plan d'exécution : nœuds (parents avant enfants), totaux et texte d'origine.</summary>
internal sealed class ExecutionPlan
{
    public List<PlanNode> Nodes { get; } = [];
    public double? PlanningMs { get; set; }
    public double? ExecutionMs { get; set; }
    /// <summary>Plan tel que donné par la base (JSON, XML ou texte), à copier.</summary>
    public string Raw { get; set; } = "";
    /// <summary>`json`, `xml` ou `text`.</summary>
    public string RawFormat { get; set; } = "text";
    public List<string> Warnings { get; } = [];

    public void Write(Utf8JsonWriter w)
    {
        w.WriteStartObject("plan");
        w.WriteStartArray("nodes");
        foreach (var n in Nodes)
        {
            w.WriteStartObject();
            w.WriteNumber("id", n.Id);
            if (n.Parent is int parent)
            {
                w.WriteNumber("parent", parent);
            }
            else
            {
                w.WriteNull("parent");
            }
            w.WriteString("operation", n.Operation);
            w.WriteString("object", n.Object);
            w.WriteString("detail", n.Detail);
            Number(w, "estimatedRows", n.EstimatedRows);
            Number(w, "actualRows", n.ActualRows);
            Number(w, "cost", n.Cost);
            Number(w, "actualMs", n.ActualMs);
            Number(w, "loops", n.Loops);
            w.WriteStartArray("warnings");
            n.Warnings.ForEach(w.WriteStringValue);
            w.WriteEndArray();
            w.WriteStartObject("extra");
            foreach (var (key, value) in n.Extra)
            {
                w.WriteString(key, value);
            }
            w.WriteEndObject();
            w.WriteEndObject();
        }
        w.WriteEndArray();
        Number(w, "planningMs", PlanningMs);
        Number(w, "executionMs", ExecutionMs);
        w.WriteString("raw", Raw);
        w.WriteString("rawFormat", RawFormat);
        w.WriteStartArray("warnings");
        Warnings.ForEach(w.WriteStringValue);
        w.WriteEndArray();
        w.WriteEndObject();
    }

    private static void Number(Utf8JsonWriter w, string name, double? value)
    {
        if (value is double v && double.IsFinite(v))
        {
            w.WriteNumber(name, Math.Round(v, 3));
        }
    }
}

/// <summary>Lecture des plans de chaque base vers <see cref="ExecutionPlan"/>.</summary>
internal static class SqlExplain
{
    // --- PostgreSQL : EXPLAIN (FORMAT JSON) ---------------------------------------------

    /// <summary>Conditions d'un nœud PostgreSQL, dans l'ordre d'affichage.</summary>
    private static readonly string[] PgConditions =
    [
        "Index Cond", "Recheck Cond", "Hash Cond", "Merge Cond", "Join Filter", "Filter",
        "One-Time Filter", "Sort Key", "Group Key", "Presorted Key",
    ];

    /// <summary>Propriétés PostgreSQL gardées en détail (blocs, mémoire, lignes écartées…).</summary>
    private static readonly string[] PgExtra =
    [
        "Rows Removed by Filter", "Rows Removed by Join Filter", "Rows Removed by Index Recheck",
        "Heap Fetches", "Shared Hit Blocks", "Shared Read Blocks", "Shared Written Blocks",
        "Temp Read Blocks", "Temp Written Blocks", "Sort Method", "Sort Space Used",
        "Sort Space Type", "Peak Memory Usage", "Hash Buckets", "Hash Batches",
        "Workers Planned", "Workers Launched", "Parallel Aware", "Strategy", "Scan Direction",
        "Output",
    ];

    public static ExecutionPlan ParsePostgres(string json)
    {
        var plan = new ExecutionPlan { Raw = json, RawFormat = "json" };
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement.ValueKind == JsonValueKind.Array
            ? document.RootElement[0]
            : document.RootElement;
        plan.PlanningMs = Double(root, "Planning Time");
        plan.ExecutionMs = Double(root, "Execution Time");
        if (root.TryGetProperty("Plan", out var top))
        {
            AddPostgres(plan, top, null);
        }
        return plan;
    }

    private static void AddPostgres(ExecutionPlan plan, JsonElement node, int? parent)
    {
        var id = plan.Nodes.Count;
        var type = Text(node, "Node Type");
        // Comme le plan texte de PostgreSQL : HashAggregate, GroupAggregate…
        if (type == "Aggregate" && Text(node, "Strategy") is "Hashed" or "Sorted" or "Mixed")
        {
            type = Text(node, "Strategy") switch
            {
                "Hashed" => "HashAggregate",
                "Sorted" => "GroupAggregate",
                _ => "MixedAggregate",
            };
        }
        var join = Text(node, "Join Type");
        // Jointure autre qu'interne : son type entre parenthèses (« Hash Join (Left) »).
        var operation = join.Length > 0 && join != "Inner" ? $"{type} ({join})" : type;
        var parallel = node.TryGetProperty("Parallel Aware", out var p) && p.ValueKind == JsonValueKind.True;
        var loops = Double(node, "Actual Loops");
        var relation = Text(node, "Relation Name");
        var index = Text(node, "Index Name");
        var alias = Text(node, "Alias");
        var target = string.Join(" ", new[]
        {
            relation.Length > 0 ? (Text(node, "Schema") is { Length: > 0 } schema ? $"{schema}.{relation}" : relation) : "",
            index.Length > 0 ? $"({index})" : "",
            alias.Length > 0 && alias != relation ? $"AS {alias}" : "",
        }.Where(s => s.Length > 0));
        var detail = new List<string>();
        foreach (var name in PgConditions)
        {
            if (node.TryGetProperty(name, out var value))
            {
                detail.Add($"{name}: {Flatten(value)}");
            }
        }
        var result = new PlanNode
        {
            Id = id,
            Parent = parent,
            Operation = parallel ? $"Parallel {operation}" : operation,
            Object = target,
            Detail = string.Join("\n", detail),
            EstimatedRows = Double(node, "Plan Rows"),
            Cost = Double(node, "Total Cost"),
            // Par boucle dans PostgreSQL : ramenés au total.
            ActualRows = Double(node, "Actual Rows") * (loops ?? 1),
            ActualMs = Double(node, "Actual Total Time") * (loops ?? 1),
            Loops = loops,
        };
        foreach (var name in PgExtra)
        {
            if (node.TryGetProperty(name, out var value) && Flatten(value) is { Length: > 0 } text && text != "0")
            {
                result.Extra[name] = text;
            }
        }
        if (node.TryGetProperty("Sort Space Type", out var space) && space.GetString() == "Disk")
        {
            result.Warnings.Add("Sort spilled to disk");
        }
        plan.Nodes.Add(result);
        if (node.TryGetProperty("Plans", out var children) && children.ValueKind == JsonValueKind.Array)
        {
            foreach (var child in children.EnumerateArray())
            {
                AddPostgres(plan, child, id);
            }
        }
    }

    // --- SQL Server : SHOWPLAN_XML / STATISTICS XML -------------------------------------

    private static readonly XNamespace Sp = "http://schemas.microsoft.com/sqlserver/2004/07/showplan";

    public static ExecutionPlan ParseSqlServer(string xml)
    {
        var plan = new ExecutionPlan { Raw = xml, RawFormat = "xml" };
        var document = XDocument.Parse(xml);
        foreach (var statement in document.Descendants(Sp + "StmtSimple"))
        {
            foreach (var missing in statement.Descendants(Sp + "MissingIndexGroup"))
            {
                var impact = missing.Attribute("Impact")?.Value;
                var index = missing.Descendants(Sp + "MissingIndex").FirstOrDefault();
                var table = index is null ? "" : Unquote($"{index.Attribute("Schema")?.Value}.{index.Attribute("Table")?.Value}");
                var columns = missing.Descendants(Sp + "Column").Select(c => Unquote(c.Attribute("Name")?.Value ?? "")).Where(c => c.Length > 0);
                plan.Warnings.Add($"Missing index on {table} ({string.Join(", ", columns)}), estimated impact {impact} %");
            }
            if (statement.Descendants(Sp + "QueryTimeStats").FirstOrDefault() is { } times)
            {
                plan.ExecutionMs = Attr(times, "ElapsedTime");
            }
            var top = statement.Element(Sp + "QueryPlan")?.Element(Sp + "RelOp");
            if (top is not null)
            {
                AddSqlServer(plan, top, null);
            }
        }
        return plan;
    }

    private static void AddSqlServer(ExecutionPlan plan, XElement relOp, int? parent)
    {
        var id = plan.Nodes.Count;
        var physical = relOp.Attribute("PhysicalOp")?.Value ?? "?";
        var logical = relOp.Attribute("LogicalOp")?.Value ?? "";
        // Éléments propres au nœud : sans descendre dans les nœuds enfants.
        var own = OwnDescendants(relOp).ToList();
        var obj = own.FirstOrDefault(e => e.Name == Sp + "Object");
        var target = obj is null
            ? ""
            : string.Join(" ", new[]
            {
                string.Join(".", new[] { obj.Attribute("Schema")?.Value, obj.Attribute("Table")?.Value }.Where(v => !string.IsNullOrEmpty(v))),
                obj.Attribute("Index")?.Value is { Length: > 0 } index ? $"({index})" : "",
            }.Where(s => s.Length > 0));
        target = Unquote(target);
        var detail = new List<string>();
        foreach (var name in new[] { "SeekPredicates", "Predicate", "ProbeResidual", "HashKeysProbe", "OrderBy" })
        {
            var element = own.FirstOrDefault(e => e.Name == Sp + name);
            var scalar = element?.Descendants(Sp + "ScalarOperator").FirstOrDefault()?.Attribute("ScalarString")?.Value;
            if (!string.IsNullOrEmpty(scalar))
            {
                detail.Add($"{name}: {scalar}");
            }
        }
        var counters = own.Where(e => e.Name == Sp + "RunTimeCountersPerThread").ToList();
        double? Sum(string attribute) => counters.Count == 0 ? null : counters.Sum(c => Attr(c, attribute) ?? 0);
        double? Max(string attribute) => counters.Count == 0 ? null : counters.Max(c => Attr(c, attribute) ?? 0);
        var node = new PlanNode
        {
            Id = id,
            Parent = parent,
            Operation = logical.Length > 0 && logical != physical ? $"{physical} ({logical})" : physical,
            Object = target,
            Detail = string.Join("\n", detail),
            EstimatedRows = Attr(relOp, "EstimateRows") * (Attr(relOp, "EstimateRewinds") is double r ? r + 1 : 1),
            Cost = Attr(relOp, "EstimatedTotalSubtreeCost"),
            ActualRows = Sum("ActualRows"),
            ActualMs = Max("ActualElapsedms"),
            Loops = Sum("ActualExecutions"),
        };
        if (Attr(relOp, "EstimateIO") is double io)
        {
            node.Extra["Estimated I/O"] = io.ToString("0.#####", CultureInfo.InvariantCulture);
        }
        if (Attr(relOp, "EstimateCPU") is double cpu)
        {
            node.Extra["Estimated CPU"] = cpu.ToString("0.#####", CultureInfo.InvariantCulture);
        }
        if (Sum("ActualLogicalReads") is double reads)
        {
            node.Extra["Logical reads"] = reads.ToString(CultureInfo.InvariantCulture);
        }
        if (relOp.Attribute("Parallel")?.Value is "1" or "true")
        {
            node.Extra["Parallel"] = "true";
        }
        foreach (var warnings in own.Where(e => e.Name == Sp + "Warnings"))
        {
            foreach (var attribute in warnings.Attributes().Where(a => a.Value is "1" or "true"))
            {
                node.Warnings.Add(attribute.Name.LocalName);
            }
            foreach (var child in warnings.Elements())
            {
                var text = child.Attribute("Expression")?.Value ?? child.Attribute("ConvertIssue")?.Value;
                node.Warnings.Add(text is null ? child.Name.LocalName : $"{child.Name.LocalName}: {text}");
            }
        }
        plan.Nodes.Add(node);
        foreach (var child in ChildRelOps(relOp))
        {
            AddSqlServer(plan, child, id);
        }
    }

    /// <summary>Descendants d'un nœud, sans entrer dans ses nœuds enfants (`RelOp`).</summary>
    private static IEnumerable<XElement> OwnDescendants(XElement relOp)
    {
        foreach (var child in relOp.Elements())
        {
            if (child.Name == Sp + "RelOp")
            {
                continue;
            }
            yield return child;
            foreach (var inner in OwnDescendants(child))
            {
                yield return inner;
            }
        }
    }

    /// <summary>Nœuds enfants : les `RelOp` les plus proches sous ce nœud.</summary>
    private static IEnumerable<XElement> ChildRelOps(XElement element)
    {
        foreach (var child in element.Elements())
        {
            if (child.Name == Sp + "RelOp")
            {
                yield return child;
            }
            else
            {
                foreach (var inner in ChildRelOps(child))
                {
                    yield return inner;
                }
            }
        }
    }

    // --- Oracle : EXPLAIN PLAN + PLAN_TABLE ---------------------------------------------

    /// <summary>Une ligne de PLAN_TABLE.</summary>
    internal sealed record OracleRow(
        int Id,
        int? ParentId,
        string Operation,
        string Options,
        string ObjectName,
        double? Cost,
        double? Cardinality,
        double? Bytes,
        string AccessPredicates,
        string FilterPredicates);

    public static ExecutionPlan BuildOracle(IEnumerable<OracleRow> rows, string text)
    {
        var plan = new ExecutionPlan { Raw = text, RawFormat = "text" };
        foreach (var row in rows.OrderBy(r => r.Id))
        {
            var detail = new List<string>();
            if (row.AccessPredicates.Length > 0)
            {
                detail.Add($"access: {row.AccessPredicates}");
            }
            if (row.FilterPredicates.Length > 0)
            {
                detail.Add($"filter: {row.FilterPredicates}");
            }
            var node = new PlanNode
            {
                Id = row.Id,
                Parent = row.ParentId,
                Operation = row.Options.Length > 0 ? $"{row.Operation} {row.Options}" : row.Operation,
                Object = row.ObjectName,
                Detail = string.Join("\n", detail),
                EstimatedRows = row.Cardinality,
                Cost = row.Cost,
            };
            if (row.Bytes is double bytes)
            {
                node.Extra["Bytes"] = bytes.ToString(CultureInfo.InvariantCulture);
            }
            plan.Nodes.Add(node);
        }
        return plan;
    }

    // --- Outils ------------------------------------------------------------------------

    private static string Text(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private static double? Double(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;

    private static string Flatten(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Array => string.Join(", ", value.EnumerateArray().Select(Flatten)),
        JsonValueKind.String => value.GetString() ?? "",
        JsonValueKind.True => "true",
        JsonValueKind.False => "",
        _ => value.ToString(),
    };

    /// <summary>Noms SQL Server sans crochets : `[dbo].[Orders]` → `dbo.Orders`.</summary>
    private static string Unquote(string name) =>
        name.Replace("[", "", StringComparison.Ordinal).Replace("]", "", StringComparison.Ordinal);

    private static double? Attr(XElement e, string name) =>
        double.TryParse(e.Attribute(name)?.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : null;
}
