using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Loginu.Sql
{
    /// <summary>Destination des lignes JSON (remplaçable dans les tests).</summary>
    public interface ISqlEventTarget
    {
        Task WriteAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken);
    }

    /// <summary>
    /// File d'attente des évènements, vidée en arrière-plan vers Loginu (HTTP) et/ou un fichier.
    /// Non bloquante : l'intercepteur ne fait qu'ajouter à la file ; pleine, elle abandonne
    /// les évènements les plus anciens plutôt que de ralentir l'application.
    /// </summary>
    public sealed class SqlEventSender : IDisposable
    {
        private readonly ConcurrentQueue<SqlEvent> _queue = new ConcurrentQueue<SqlEvent>();
        private readonly int _capacity;
        private int _count;
        private readonly LoginuSqlOptions _options;
        private readonly IReadOnlyList<ISqlEventTarget> _targets;
        private readonly CancellationTokenSource _stop = new CancellationTokenSource();
        private readonly Task _loop;
        private long _dropped;

        public SqlEventSender(LoginuSqlOptions options, IReadOnlyList<ISqlEventTarget>? targets = null)
        {
            _options = options;
            _targets = targets ?? DefaultTargets(options);
            _capacity = Math.Max(16, options.QueueCapacity);
            _loop = Task.Run(RunAsync);
        }

        /// <summary>Évènements abandonnés faute de place (Loginu injoignable longtemps).</summary>
        public long Dropped => Interlocked.Read(ref _dropped);

        public void Enqueue(SqlEvent e)
        {
            if (_options.Filter != null && !_options.Filter(e))
            {
                return;
            }
            _queue.Enqueue(e);
            // Pleine : le plus ancien est abandonné, l'application n'attend jamais.
            if (Interlocked.Increment(ref _count) > _capacity && TryTake(out _))
            {
                Interlocked.Increment(ref _dropped);
            }
        }

        /// <summary>Envoie ce qui attend (fin de l'application, tests).</summary>
        public async Task FlushAsync()
        {
            var lines = new List<string>();
            while (TryTake(out var e))
            {
                lines.Add(SqlEventJson.Write(e, _options));
            }
            await SendAsync(lines, CancellationToken.None).ConfigureAwait(false);
        }

        private bool TryTake(out SqlEvent e)
        {
            if (!_queue.TryDequeue(out e!))
            {
                return false;
            }
            Interlocked.Decrement(ref _count);
            return true;
        }

        private async Task RunAsync()
        {
            var lines = new List<string>();
            while (!_stop.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(_options.FlushInterval, _stop.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                while (lines.Count < 5000 && TryTake(out var e))
                {
                    lines.Add(SqlEventJson.Write(e, _options));
                }
                if (lines.Count > 0)
                {
                    await SendAsync(lines, _stop.Token).ConfigureAwait(false);
                    lines.Clear();
                }
            }
        }

        private async Task SendAsync(List<string> lines, CancellationToken cancellationToken)
        {
            if (lines.Count == 0)
            {
                return;
            }
            foreach (var target in _targets)
            {
                try
                {
                    await target.WriteAsync(lines, cancellationToken).ConfigureAwait(false);
                }
                catch (Exception e) when (e is HttpRequestException || e is IOException || e is TaskCanceledException || e is UnauthorizedAccessException)
                {
                    // Loginu injoignable ou fichier verrouillé : ces évènements sont perdus,
                    // l'application continue.
                    Interlocked.Add(ref _dropped, lines.Count);
                }
            }
        }

        private static List<ISqlEventTarget> DefaultTargets(LoginuSqlOptions options)
        {
            var targets = new List<ISqlEventTarget>();
            if (options.LoginuUrl != null)
            {
                targets.Add(new HttpTarget(options));
            }
            if (!string.IsNullOrWhiteSpace(options.FilePath))
            {
                targets.Add(new FileTarget(options.FilePath!));
            }
            return targets;
        }

        public void Dispose()
        {
            _stop.Cancel();
            try
            {
                _loop.Wait(TimeSpan.FromSeconds(2));
                FlushAsync().Wait(TimeSpan.FromSeconds(2));
            }
            catch (AggregateException)
            {
            }
            foreach (var target in _targets)
            {
                (target as IDisposable)?.Dispose();
            }
            _stop.Dispose();
        }
    }

    /// <summary>`POST /ingest/{source}` de Loginu, une ligne JSON par requête.</summary>
    public sealed class HttpTarget : ISqlEventTarget, IDisposable
    {
        private readonly HttpClient _http;
        private readonly Uri _endpoint;

        public HttpTarget(LoginuSqlOptions options, HttpMessageHandler? handler = null)
        {
            _http = handler == null ? new HttpClient() : new HttpClient(handler);
            _http.Timeout = TimeSpan.FromSeconds(10);
            if (!string.IsNullOrEmpty(options.Token))
            {
                _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", options.Token);
            }
            var root = options.LoginuUrl!.ToString();
            _endpoint = new Uri(new Uri(root.EndsWith("/", StringComparison.Ordinal) ? root : root + "/"), "ingest/" + Uri.EscapeDataString(options.SourceName));
        }

        public Uri Endpoint => _endpoint;

        public async Task WriteAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken)
        {
            var body = new StringBuilder();
            foreach (var line in lines)
            {
                body.Append(line).Append('\n');
            }
            using var content = new StringContent(body.ToString(), Encoding.UTF8);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/x-ndjson");
            using var response = await _http.PostAsync(_endpoint, content, cancellationToken).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
        }

        public void Dispose() => _http.Dispose();
    }

    /// <summary>Fichier JSON lignes (ajout), à ouvrir dans Loginu.</summary>
    public sealed class FileTarget : ISqlEventTarget, IDisposable
    {
        private readonly string _path;
        private readonly SemaphoreSlim _lock = new SemaphoreSlim(1, 1);

        public FileTarget(string path)
        {
            _path = path;
        }

        public async Task WriteAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken)
        {
            await _lock.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                using var stream = new FileStream(_path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
                using var writer = new StreamWriter(stream, new UTF8Encoding(false));
                foreach (var line in lines)
                {
                    await writer.WriteLineAsync(line).ConfigureAwait(false);
                }
            }
            finally
            {
                _lock.Release();
            }
        }

        public void Dispose() => _lock.Dispose();
    }
}
