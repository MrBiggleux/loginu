import { Plug, Plus, Radio, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useLocale, useT } from '../i18n';
import { formatCount } from '../lib/text';
import type { StreamInfo } from '../lib/types';
import { backend } from '../lib/backend';
import { useDotnet } from '../store/dotnet';
import { forgetStream, useStreams } from '../store/streams';
import { useViews, type ViewTab } from '../store/views';
import { ProfilerMenu } from './panels/ProfilerMenu';

/** Un flux est « actif » s'il a reçu des évènements dans les dernières secondes. */
const LIVE_MS = 5_000;

/**
 * Flux reçus par le réseau : un clic ouvre le flux dans un nouvel onglet ; `tab` : bouton
 * pour l'ajouter à cette vue (les flux qu'elle affiche déjà sont omis).
 */
export function StreamList({ tab }: { tab?: ViewTab }) {
  const { status, streams } = useStreams();
  const t = useT();
  const shown = streams.filter((s) => !tab?.sources.some((src) => src.path === s.path));
  if (!status && shown.length === 0) return null;
  const address = status?.http ?? status?.udp ?? status?.syslog;

  return (
    <section className="streams">
      <header>
        <Radio size={13} className={status ? 'listening' : undefined} />
        <h2>{t('ingest.streams')}</h2>
        {/* Profileur .NET : ses piles arrivent par la réception HTTP, comme un flux. */}
        {status?.http && <ProfilerMenu />}
        {status?.http && backend.kind !== 'server' && (
          <button
            className="icon-btn small"
            title={`${t('dotnet.button')} — ${t('dotnet.hint')}`}
            onClick={() => useDotnet.getState().show('launch')}
          >
            <Plug size={13} />
          </button>
        )}
      </header>
      {shown.length === 0 && address && (
        <p className="waiting">{t('ingest.waiting', { address })}</p>
      )}
      <ul>
        {shown.map((stream, i) => (
          <StreamItem key={stream.name} stream={stream} tab={tab} index={i} />
        ))}
      </ul>
    </section>
  );
}

function StreamItem({ stream, tab, index }: { stream: StreamInfo; tab?: ViewTab; index: number }) {
  const t = useT();
  const locale = useLocale();
  const checkedAt = useStreams((s) => s.checkedAt);
  const live = checkedAt - stream.lastSeen < LIVE_MS;
  const { openPaths } = useViews.getState();
  const time = new Date(stream.lastSeen).toLocaleTimeString(locale);

  return (
    <li style={{ '--i': index } as CSSProperties}>
      <button
        className="stream-item"
        title={`${t('ingest.open')} — ${stream.remote}`}
        onClick={() => void openPaths([stream.path])}
      >
        <span
          className={`live-dot${live ? ' live' : ''}`}
          title={live ? t('ingest.live') : undefined}
        />
        <span className="text">
          <span className="name">{stream.name}</span>
          <span className="meta">
            <span className="protocol">{stream.protocol.toUpperCase()}</span>
            {t('ingest.events', { count: formatCount(stream.events) })} ·{' '}
            {t('ingest.lastSeen', { time })}
          </span>
        </span>
      </button>
      <div className="actions">
        {tab && (
          <button
            className="icon-btn small"
            title={t('ingest.addToView')}
            onClick={() => void openPaths([stream.path], tab.id)}
          >
            <Plus size={14} />
          </button>
        )}
        <button
          className="icon-btn small"
          title={t('ingest.remove')}
          onClick={() => void forgetStream(stream.name)}
        >
          <X size={13} />
        </button>
      </div>
    </li>
  );
}
