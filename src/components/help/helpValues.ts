import { useT } from '../../i18n';
import type { HelpValues } from '../../help';
import { backend } from '../../lib/backend';
import { modLabel } from '../../lib/shortcuts';
import { useSettings } from '../../store/settings';
import { useStreams } from '../../store/streams';

/**
 * Valeurs reprises dans les extraits : adresses et ports réglés sur ce poste, ou ceux du
 * serveur Loginu dans l'interface web.
 */
export function useHelpValues(): HelpValues {
  const ingest = useSettings((s) => s.ingest);
  const language = useSettings((s) => s.language);
  const status = useStreams((s) => s.status);
  const t = useT();
  const port = (address: string | null | undefined, fallback: number) =>
    address?.split(':').pop() ?? String(fallback);
  if (backend.kind === 'server') {
    const origin = window.location.origin;
    return {
      http: origin,
      otlp: origin,
      udpPort: port(status?.udp, 7071),
      syslogPort: port(status?.syslog, 514),
      host: window.location.hostname,
      mod: modLabel(t),
    };
  }
  return {
    http: `http://localhost:${ingest.httpPort}`,
    otlp: `http://localhost:${ingest.otlpPort}`,
    udpPort: String(ingest.udpPort),
    syslogPort: String(ingest.syslogPort),
    host: language === 'fr' ? 'adresse-de-ce-poste' : 'this-machine-address',
    mod: modLabel(t),
  };
}
