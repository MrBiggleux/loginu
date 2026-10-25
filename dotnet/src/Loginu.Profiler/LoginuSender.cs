using System.Net.Http.Headers;
using System.Text;

namespace Loginu.Profiler;

/// <summary>Destination des lignes JSON : Loginu (HTTP) ou un fichier.</summary>
internal interface ISink : IAsyncDisposable
{
    Task SendAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken);
}

/// <summary>
/// Envoie les lignes à la réception HTTP de Loginu (`POST /ingest/{source}`, une ligne JSON
/// par évènement) : application de bureau ou `loginu-server`, avec son jeton éventuel. Les
/// lignes d'un envoi raté sont gardées pour le suivant (dans une limite), pour ne pas perdre
/// une fenêtre si Loginu redémarre.
/// </summary>
internal sealed class LoginuSender : ISink
{
    private const int MaxPending = 200_000;
    private readonly HttpClient _http;
    private readonly Uri _endpoint;
    private readonly List<string> _pending = new();
    private readonly TextWriter _log;

    public LoginuSender(Uri loginu, string source, string? token, TextWriter log, HttpMessageHandler? handler = null)
    {
        _http = handler is null ? new HttpClient() : new HttpClient(handler);
        _http.Timeout = TimeSpan.FromSeconds(10);
        if (!string.IsNullOrEmpty(token))
        {
            _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        _endpoint = new Uri(loginu, $"ingest/{Uri.EscapeDataString(source)}");
        _log = log;
    }

    public Uri Endpoint => _endpoint;

    public async Task SendAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken)
    {
        _pending.AddRange(lines);
        if (_pending.Count > MaxPending)
        {
            _pending.RemoveRange(0, _pending.Count - MaxPending);
        }
        if (_pending.Count == 0)
        {
            return;
        }
        var body = new StringBuilder();
        foreach (var line in _pending)
        {
            body.Append(line).Append('\n');
        }
        try
        {
            using var content = new StringContent(body.ToString(), Encoding.UTF8);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/x-ndjson");
            using var response = await _http.PostAsync(_endpoint, content, cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
            {
                _pending.Clear();
            }
            else
            {
                await _log.WriteLineAsync($"Loginu a refusé l'envoi ({(int)response.StatusCode} {response.ReasonPhrase}) : nouvel essai à la prochaine fenêtre.").ConfigureAwait(false);
            }
        }
        catch (HttpRequestException e)
        {
            await _log.WriteLineAsync($"Loginu injoignable ({e.Message}) : nouvel essai à la prochaine fenêtre.").ConfigureAwait(false);
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            await _log.WriteLineAsync("Loginu ne répond pas : nouvel essai à la prochaine fenêtre.").ConfigureAwait(false);
        }
    }

    public ValueTask DisposeAsync()
    {
        _http.Dispose();
        return ValueTask.CompletedTask;
    }
}

/// <summary>Écrit les lignes dans un fichier JSON lignes, à ouvrir ensuite dans Loginu.</summary>
internal sealed class FileSink : ISink
{
    private readonly StreamWriter _writer;

    public FileSink(string path)
    {
        _writer = new StreamWriter(path, append: true, new UTF8Encoding(false));
    }

    public async Task SendAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken)
    {
        foreach (var line in lines)
        {
            await _writer.WriteLineAsync(line.AsMemory(), cancellationToken).ConfigureAwait(false);
        }
        await _writer.FlushAsync(cancellationToken).ConfigureAwait(false);
    }

    public ValueTask DisposeAsync() => _writer.DisposeAsync();
}
