import { useT } from '../../i18n';
import { backend } from '../../lib/backend';
import { useSettings, type IngestSettings } from '../../store/settings';
import { useHelp } from '../../store/help';
import { ingestConfig, useStreams } from '../../store/streams';
import { Select } from '../Select';
import { Setting, Switch } from '../ui';

const BUFFERS = [8, 32, 128, 512];

/** Conseil selon l'erreur d'ouverture d'un port : déjà pris, ou réservé à l'administrateur. */
function portHint(error: string) {
  if (/in use|os error (48|98|10048)/i.test(error)) return 'ingest.portInUse' as const;
  if (/permission denied|access|os error (13|10013)/i.test(error))
    return 'ingest.portDenied' as const;
  return null;
}

/** Réception de logs par le réseau : ports, accès distant, mémoire, exemples d'envoi. */
export function NetworkTab() {
  const ingest = useSettings((s) => s.ingest);
  const set = useSettings((s) => s.set);
  const status = useStreams((s) => s.status);
  const t = useT();
  const update = (patch: Partial<IngestSettings>) => set({ ingest: { ...ingest, ...patch } });
  const addresses = [
    status?.http && `HTTP ${status.http}`,
    status?.udp && `UDP ${status.udp}`,
    status?.syslog && `Syslog ${status.syslog}`,
    status?.otlp && `OTLP ${status.otlp}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const config = ingestConfig(ingest);
  const http = `http://${(config.http ?? '127.0.0.1:5341').replace('0.0.0.0', 'localhost')}`;
  const udpPort = ingest.udpPort;
  const syslogPort = ingest.syslogPort;
  const otlp = `http://${(config.otlp ?? '127.0.0.1:4318').replace('0.0.0.0', 'localhost')}`;

  if (backend.kind === 'server') {
    const origin = window.location.origin;
    return (
      <section className="section">
        <h3>{t('ingest.title')}</h3>
        <p className="hint">{t('ingest.hint')}</p>
        <p className="hint">
          {t('ingest.server', {
            http: `${origin}/ingest`,
            otlp: `${origin}/v1/traces`,
            udp: status?.udp ?? t('ingest.serverNoUdp'),
            syslog: status?.syslog ?? t('ingest.serverNoSyslog'),
          })}
        </p>
        <pre className="code-sample">{`curl -X POST "${origin}/ingest?source=mon-api" \\
  -H "Authorization: Bearer <jeton>" \\
  -d '{"@t":"2026-10-19T09:41:02Z","@l":"Warning","@m":"Stock faible"}'

# .NET (OpenTelemetry.Exporter.OpenTelemetryProtocol) : variables d'environnement
OTEL_EXPORTER_OTLP_ENDPOINT=${origin}
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <jeton>

// Serilog (Serilog.Sinks.Seq)
.WriteTo.Seq("${origin}", apiKey: "<jeton>")

# rsyslog (/etc/rsyslog.d/loginu.conf) : @@ en TCP, @ en UDP
*.* @@${window.location.hostname}:${status?.syslog?.split(':').pop() ?? '514'}`}</pre>
      </section>
    );
  }

  return (
    <>
      <section className="section">
        <h3>{t('ingest.title')}</h3>
        <p className="hint">{t('ingest.hint')}</p>
        <Setting title={t('ingest.enable')} desc={t('ingest.enableHint')}>
          <Switch on={ingest.enabled} onChange={(enabled) => update({ enabled })} />
        </Setting>
        <p className={`ingest-status${status && addresses ? ' on' : ''}`}>
          <span className="live-dot live" />
          {!status
            ? t('ingest.stopped')
            : addresses
              ? t('ingest.listening', { addresses })
              : t('ingest.noProtocol')}
        </p>
        {status?.error && (
          <div className="ingest-error" role="alert">
            {status.error.split(' ; ').map((line) => (
              <p key={line}>
                {line}
                {portHint(line) && <span className="hint">{t(portHint(line)!)}</span>}
              </p>
            ))}
          </div>
        )}
      </section>

      <section className="section">
        <Setting title={t('ingest.http')} desc={t('ingest.httpHint')}>
          <div className="setting-controls">
            <PortInput value={ingest.httpPort} onChange={(httpPort) => update({ httpPort })} />
            <Switch on={ingest.http} onChange={(http) => update({ http })} />
          </div>
        </Setting>
        <Setting title={t('ingest.udp')} desc={t('ingest.udpHint')}>
          <div className="setting-controls">
            <PortInput value={ingest.udpPort} onChange={(udpPort) => update({ udpPort })} />
            <Switch on={ingest.udp} onChange={(udp) => update({ udp })} />
          </div>
        </Setting>
        <Setting title={t('ingest.syslog')} desc={t('ingest.syslogHint')}>
          <div className="setting-controls">
            <PortInput
              value={ingest.syslogPort}
              onChange={(syslogPort) => update({ syslogPort })}
            />
            <Switch on={ingest.syslog} onChange={(syslog) => update({ syslog })} />
          </div>
        </Setting>
        <Setting title={t('ingest.otlp')} desc={t('ingest.otlpHint')}>
          <div className="setting-controls">
            <PortInput value={ingest.otlpPort} onChange={(otlpPort) => update({ otlpPort })} />
            <Switch on={ingest.otlp} onChange={(otlp) => update({ otlp })} />
          </div>
        </Setting>
        <Setting title={t('ingest.remote')} desc={t('ingest.remoteHint')}>
          <Switch on={ingest.remote} onChange={(remote) => update({ remote })} />
        </Setting>
        <Setting title={t('ingest.buffer')} desc={t('ingest.bufferHint')}>
          <Select
            aria-label={t('ingest.buffer')}
            value={String(ingest.maxMb)}
            style={{ width: 140 }}
            onChange={(mb) => update({ maxMb: Number(mb) })}
            options={BUFFERS.map((mb) => ({ value: String(mb), label: `${mb} Mo` }))}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('ingest.examples')}</h3>
        <p className="hint">
          <button className="help-link" onClick={() => useHelp.getState().show('overview')}>
            {t('ingest.guides')}
          </button>
        </p>
        <pre className="code-sample">{`# curl
curl -X POST "${http}/ingest?source=mon-api" \\
  -d '{"@t":"2026-10-19T09:41:02Z","@l":"Warning","@m":"Stock faible"}'

// Serilog (Serilog.Sinks.Seq)
.WriteTo.Seq("${http}")

// .NET : traces et logs OpenTelemetry (OpenTelemetry.Extensions.Hosting,
// OpenTelemetry.Exporter.OpenTelemetryProtocol, OpenTelemetry.Instrumentation.*)
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("mon-api"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddSqlClientInstrumentation()
        .AddOtlpExporter(o => o.Endpoint = new Uri("${otlp}/v1/traces")))
    .WithLogging(l => l
        .AddOtlpExporter(o => o.Endpoint = new Uri("${otlp}/v1/logs")));

<!-- log4net -->
<appender name="Loginu" type="log4net.Appender.UdpAppender">
  <remoteAddress value="127.0.0.1" />
  <remotePort value="${udpPort}" />
  <layout type="log4net.Layout.XmlLayoutSchemaLog4j" />
</appender>

# rsyslog (/etc/rsyslog.d/loginu.conf) : @@ en TCP, @ en UDP
*.* @@<adresse de ce poste>:${syslogPort}

# Test depuis Linux
logger -n <adresse de ce poste> -P ${syslogPort} -T --rfc5424 "Bonjour Loginu"`}</pre>
      </section>
    </>
  );
}

/** Port validé à la sortie du champ (1 à 65 535). */
function PortInput({ value, onChange }: { value: number; onChange: (port: number) => void }) {
  return (
    <input
      key={value}
      className="input port-input"
      type="number"
      min={1}
      max={65535}
      defaultValue={value}
      onBlur={(e) => {
        const port = Math.round(Number(e.target.value));
        if (port >= 1 && port <= 65535 && port !== value) onChange(port);
        else e.target.value = String(value);
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}
