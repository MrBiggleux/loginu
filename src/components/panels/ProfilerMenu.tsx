import { Cpu, Play, RotateCw, Square } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { describeError, isEngineError } from '../../i18n/errors';
import { backend } from '../../lib/backend';
import type { DotnetProcess, ProfilerSession } from '../../lib/types';
import { useHelp } from '../../store/help';
import { useSettings } from '../../store/settings';
import { useViews } from '../../store/views';
import { Popover } from '../Popover';

/** Attente du flux d'une session : la première fenêtre (2 s) arrive, puis la vue s'ouvre. */
const OPEN_TIMEOUT_MS = 20_000;
const POLL_MS = 500;

/**
 * Profileur .NET en direct : liste les processus .NET de la machine (compagnon
 * `loggy-dotnet`), lance ou arrête leur profilage. Les piles arrivent par la réception HTTP
 * dans un flux, ouvert dans une vue dès les premières piles.
 */
export function ProfilerMenu() {
  const t = useT();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (backend.kind === 'server') return null;
  return (
    <>
      <button
        className={`btn ghost small${anchor ? ' active' : ''}`}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        title={t('profiler.hint')}
      >
        <Cpu size={13} />
        {t('profiler.button')}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={420}>
          <ProfilerList onOpened={() => setAnchor(null)} />
        </Popover>
      )}
    </>
  );
}

function ProfilerList({ onOpened }: { onOpened: () => void }) {
  const t = useT();
  const path = useSettings((s) => s.profilerPath);
  const [processes, setProcesses] = useState<DotnetProcess[] | null>(null);
  const [sessions, setSessions] = useState<ProfilerSession[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState<number | null>(null);

  const refresh = useCallback(() => {
    setError(null);
    Promise.all([backend.profilerProcesses(path), backend.profilerSessions()])
      .then(([list, active]) => {
        setProcesses(list);
        setSessions(active);
      })
      .catch((e) => {
        setProcesses([]);
        setError(e);
      });
  }, [path]);

  // Liste lue à l'ouverture, puis relue toutes les 3 s (processus lancés ou arrêtés).
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  const start = async (p: DotnetProcess) => {
    setPending(p.pid);
    setError(null);
    try {
      const session = await backend.profilerStart(path, p.pid, p.name);
      setSessions((s) => [...s.filter((x) => x.pid !== p.pid), session]);
      useViews.getState().toast(t('profiler.started', { name: p.name }), 'info');
      onOpened();
      void openWhenReady(session.source);
    } catch (e) {
      setError(e);
    } finally {
      setPending(null);
    }
  };

  const stop = async (pid: number) => {
    setPending(pid);
    await backend.profilerStop(pid).catch(setError);
    setSessions((s) => s.filter((x) => x.pid !== pid));
    setPending(null);
  };

  const notFound = isEngineError(error) && error.code === 'profilerNotFound';
  const running = new Map(sessions.filter((s) => s.running).map((s) => [s.pid, s]));

  return (
    <div className="profiler-menu">
      <header>
        <strong>{t('profiler.title')}</strong>
        <button className="icon-btn small" onClick={refresh} title={t('profiler.refresh')}>
          <RotateCw size={13} />
        </button>
      </header>
      {!!error && <p className="profiler-error">{describeError(error, t)}</p>}
      {notFound && <CompanionSetup />}
      {processes === null ? (
        <p className="muted">{t('common.loading')}</p>
      ) : processes.length === 0 && !error ? (
        <p className="muted">{t('profiler.none')}</p>
      ) : (
        <ul className="profiler-processes">
          {processes.map((p) => {
            const session = running.get(p.pid);
            return (
              <li key={p.pid} className={session ? 'running' : ''}>
                <div className="what">
                  <span className="name">
                    {session && <span className="live-dot" />}
                    {p.name}
                    <span className="pid">{p.pid}</span>
                  </span>
                  <span className="command" title={p.commandLine}>
                    {p.commandLine}
                  </span>
                </div>
                {session ? (
                  <button
                    className="btn small"
                    disabled={pending === p.pid}
                    onClick={() => void stop(p.pid)}
                  >
                    <Square size={11} />
                    {t('profiler.stop')}
                  </button>
                ) : (
                  <button
                    className="btn primary small"
                    disabled={pending === p.pid}
                    onClick={() => void start(p)}
                  >
                    <Play size={11} />
                    {t('profiler.start')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {sessions
        .filter((s) => !s.running && s.message)
        .map((s) => (
          <p key={s.pid} className="profiler-error">
            {s.name} ({s.pid}) : {s.message}
          </p>
        ))}
      <p className="profiler-note">
        {t('profiler.note')}{' '}
        <button className="help-link" onClick={() => useHelp.getState().show('profiler')}>
          {t('profiler.learnMore')}
        </button>
      </p>
    </div>
  );
}

/** Compagnon introuvable : son chemin, ou la commande pour l'installer. */
function CompanionSetup() {
  const t = useT();
  const path = useSettings((s) => s.profilerPath);
  const [draft, setDraft] = useState(path);
  return (
    <div className="profiler-setup">
      <span>{t('profiler.install')}</span>
      <code>dotnet tool install --global loggy-dotnet --add-source ./dotnet/nupkg</code>
      <label>
        {t('profiler.path')}
        <input
          className="input"
          value={draft}
          placeholder="loggy-dotnet"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => useSettings.getState().set({ profilerPath: draft.trim() })}
          onKeyDown={(e) =>
            e.key === 'Enter' && useSettings.getState().set({ profilerPath: draft.trim() })
          }
        />
      </label>
    </div>
  );
}

/** Ouvre le flux de la session dans une vue dès qu'il existe (premières piles reçues). */
async function openWhenReady(source: string) {
  const path = `stream://${source}`;
  const deadline = Date.now() + OPEN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const streams = await backend.listStreams().catch(() => []);
    if (streams.some((s) => s.path === path)) {
      const views = useViews.getState();
      if (!views.tabs.some((tab) => tab.sources.some((s) => s.path === path)))
        await views.openPaths([path]);
      return;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
