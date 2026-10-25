using System.Net;
using System.Text.Json;

namespace Loginu.Profiler.Tests;

public class StackAggregatorTests
{
    private static readonly DateTime T0 = new(2026, 10, 19, 7, 41, 2, DateTimeKind.Utc);

    [Fact]
    public void Cumule_les_echantillons_par_fenetre_thread_et_pile()
    {
        var aggregator = new StackAggregator("api-commandes", 42);
        string[] load = ["Program.Main", "OrderService.Load(int)", "SqlCommand.ExecuteReader()"];
        aggregator.Add(new Sample(T0, 1, load, 1));
        aggregator.Add(new Sample(T0.AddMilliseconds(30), 1, load, 1));
        // Autre thread, autre fenêtre de 100 ms.
        aggregator.Add(new Sample(T0, 2, load, 1));
        aggregator.Add(new Sample(T0.AddMilliseconds(150), 1, load, 1));

        var lines = aggregator.Drain().Select(l => JsonDocument.Parse(l).RootElement).ToList();
        Assert.Equal(3, lines.Count);
        var first = lines[0];
        Assert.Equal("2026-10-19T07:41:02.000Z", first.GetProperty("timestamp").GetString());
        Assert.Equal("Program.Main;OrderService.Load;SqlCommand.ExecuteReader", first.GetProperty("frames").GetString());
        Assert.Equal("SqlCommand.ExecuteReader", first.GetProperty("message").GetString());
        Assert.Equal(2, first.GetProperty("samples").GetInt32());
        Assert.Equal(2.0, first.GetProperty("weight").GetDouble());
        Assert.Equal("1", first.GetProperty("thread").GetString());
        Assert.Equal("api-commandes", first.GetProperty("process").GetString());
        Assert.Equal(0, aggregator.Count);
    }

    [Theory]
    [InlineData("OrderService.Load(int, string)", "OrderService.Load")]
    [InlineData("Generic<A;B>.Run", "Generic<A,B>.Run")]
    [InlineData("  Program.Main  ", "Program.Main")]
    public void Nettoie_les_noms_de_cadres(string frame, string expected) =>
        Assert.Equal(expected, StackAggregator.Clean(frame));

    [Fact]
    public void Lit_les_options()
    {
        var options = Options.Parse(["--pid", "1234", "--waits", "--window", "0.5"]);
        Assert.Equal(1234, options.Int("pid"));
        Assert.True(options.Flag("waits"));
        Assert.Equal(0.5, options.Double("window"));
        Assert.Throws<ArgumentException>(() => Options.Parse(["--pid"]));
        Assert.Throws<ArgumentException>(() => Options.Parse(["--window", "-1"]).Double("window"));
    }

    [Fact]
    public async Task Envoie_a_Loginu_et_garde_les_lignes_d_un_envoi_rate()
    {
        var handler = new RecordingHandler { Status = HttpStatusCode.ServiceUnavailable };
        await using var sender = new LoginuSender(new Uri("http://loginu:5341/"), "profile-api", "secret", TextWriter.Null, handler);
        Assert.Equal("http://loginu:5341/ingest/profile-api", sender.Endpoint.ToString());

        await sender.SendAsync(["{\"a\":1}"], CancellationToken.None);
        handler.Status = HttpStatusCode.OK;
        await sender.SendAsync(["{\"b\":2}"], CancellationToken.None);

        Assert.Equal(2, handler.Bodies.Count);
        Assert.Equal("{\"a\":1}\n{\"b\":2}\n", handler.Bodies[1]);
        Assert.Equal("Bearer secret", handler.Authorization);
        await sender.SendAsync([], CancellationToken.None);
        Assert.Equal(2, handler.Bodies.Count);
    }

    private sealed class RecordingHandler : HttpMessageHandler
    {
        public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;
        public List<string> Bodies { get; } = [];
        public string? Authorization { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            Authorization = request.Headers.Authorization?.ToString();
            return new HttpResponseMessage(Status);
        }
    }
}
