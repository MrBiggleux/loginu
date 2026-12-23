using System.Text.Json;
using Microsoft.Data.SqlClient;
using Npgsql;
using NpgsqlTypes;
using Oracle.ManagedDataAccess.Client;

namespace Loginu.Profiler.Tests;

/// <summary>`sql` : lecture de la demande, paramètres de chaque pilote, valeurs lisibles, erreurs.</summary>
public sealed class SqlRunnerTests
{
    [Fact]
    public void Lit_la_demande_json()
    {
        var request = SqlRequest.Parse("""
            {"provider":"postgres","connectionString":"Host=db;Username=app","password":"s3cret",
             "sql":"SELECT 1","parameters":[{"name":"@id","value":"5"},{"name":":nom","value":null},{"name":" ","value":"x"}],
             "maxRows":0,"rollback":false}
            """);
        Assert.Equal("postgres", request.Provider);
        Assert.Equal("s3cret", request.Password);
        Assert.Equal([new SqlParameterValue("@id", "5"), new SqlParameterValue(":nom", null)], request.Parameters);
        Assert.Equal(1, request.MaxRows);
        Assert.Equal(30, request.Timeout);
        Assert.False(request.Rollback);
        Assert.Throws<ArgumentException>(() => SqlRequest.Parse("""{"connectionString":"x"}"""));
    }

    [Fact]
    public void Nomme_les_parametres_comme_chaque_pilote()
    {
        using var sql = new SqlCommand();
        var p = SqlRunner.Parameter("sqlserver", sql, new SqlParameterValue(":id", "5"));
        Assert.Equal("@id", p.ParameterName);
        Assert.Equal("5", p.Value);
        Assert.Equal(DBNull.Value, SqlRunner.Parameter("sqlserver", sql, new SqlParameterValue("@x", "null")).Value);

        using var pg = new NpgsqlCommand();
        var named = (NpgsqlParameter)SqlRunner.Parameter("postgres", pg, new SqlParameterValue("@id", "5"));
        Assert.Equal("id", named.ParameterName);
        // Type déduit par PostgreSQL d'après la requête (une valeur de log est du texte).
        Assert.Equal(NpgsqlDbType.Unknown, named.NpgsqlDbType);
        Assert.Equal("", SqlRunner.Parameter("postgres", pg, new SqlParameterValue("$1", "5")).ParameterName);

        using var oracle = new OracleCommand();
        var date = SqlRunner.Parameter("oracle", oracle, new SqlParameterValue(":since", "2026-10-20T08:30:00"));
        Assert.Equal("since", date.ParameterName);
        Assert.Equal(new DateTime(2026, 10, 20, 8, 30, 0), date.Value);
        Assert.Equal("12", SqlRunner.Parameter("oracle", oracle, new SqlParameterValue(":n", "12")).Value);
    }

    [Fact]
    public void Ecrit_des_valeurs_lisibles()
    {
        Assert.Equal("2026-10-20", SqlRunner.Format(new DateTime(2026, 10, 20)));
        Assert.Equal("2026-10-20 08:30:00.5", SqlRunner.Format(new DateTime(2026, 10, 20, 8, 30, 0, 500)));
        Assert.Equal("1.5", SqlRunner.Format(1.5m));
        Assert.Equal("0x0AFF", SqlRunner.Format(new byte[] { 10, 255 }));
        Assert.Equal("true", SqlRunner.Format(true));
        Assert.EndsWith("…", SqlRunner.Format(new string('x', 20_000)), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Signale_les_erreurs_en_json()
    {
        var unknown = JsonElement.Parse(await SqlRunner.RunAsync(new SqlRequest { Provider = "mysql", ConnectionString = "x" }));
        Assert.Contains("mysql", unknown.GetProperty("error").GetString(), StringComparison.Ordinal);

        // Serveur injoignable : l'erreur du pilote, sans exception.
        var unreachable = JsonElement.Parse(await SqlRunner.RunAsync(new SqlRequest
        {
            Provider = "postgres",
            ConnectionString = "Host=127.0.0.1;Port=1;Username=x;Timeout=2",
            Sql = "SELECT 1",
        }));
        Assert.False(string.IsNullOrEmpty(unreachable.GetProperty("error").GetString()));
    }

    [Fact]
    public async Task Sql_server_vecteurs_en_texte_et_reglages_reseau_du_pilote()
    {
        SqlRequest Request(string connectionString) => new()
        {
            Provider = "sqlserver",
            ConnectionString = connectionString,
            Password = "x",
            Sql = "SELECT 1",
        };
        await using (var connection = SqlRunner.Connect(Request(@"Server=(localdb)\Test;User Id=x"), []))
        {
            var used = new System.Data.Common.DbConnectionStringBuilder { ConnectionString = connection.ConnectionString };
            Assert.Equal("Off", (string)used["Vector Type Support"], ignoreCase: true);
            // Valeur par défaut de SqlClient 8, à ne pas rendre explicite : elle échouerait avec
            // les canaux nommés, LocalDB ou un partenaire de basculement.
            Assert.False(used.ContainsKey("Multi Subnet Failover"));
            Assert.False(used.ContainsKey("MultiSubnetFailover"));
        }

        // Le vrai pilote répond (pas la version netstandard2.0, qui refuse la plateforme).
        var unreachable = JsonElement.Parse(await SqlRunner.RunAsync(Request("Server=tcp:127.0.0.1,1;User Id=x;Connect Timeout=2")));
        var error = unreachable.GetProperty("error").GetString();
        Assert.False(string.IsNullOrEmpty(error));
        Assert.DoesNotContain("not supported on this platform", error, StringComparison.OrdinalIgnoreCase);
    }
}
