import {
  BookOpen,
  Check,
  Copy,
  Database,
  FileCode2,
  FolderOpen,
  Play,
  Plug,
  Square,
  Terminal,
  Wand2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import { backend } from '../../lib/backend';
import { quoteArg, splitArgs } from '../../lib/commandLine';
import type { EnvShell, LaunchSession } from '../../lib/types';
import { useDotnet, type DotnetTab } from '../../store/dotnet';
import { useHelp } from '../../store/help';
import { useSettings } from '../../store/settings';
import { ensureHttpIngest, openStreamWhenReady } from '../../store/streams';
import { useViews } from '../../store/views';
import { Segmented, Switch } from '../ui';

/** Liste des applications lancées : relue régulièrement (application arrêtée, messages). */
const REFRESH_MS = 2000;

/**
 * Assistant « Application .NET » : Loginu exécute lui-même les commandes du compagnon
 * `loginu-dotnet` (livré avec l'application), et active la réception HTTP si besoin.
 * - Lancer : l'application démarre avec le startup hook, ses requêtes SQL arrivent.
 * - Variables : pour une application lancée ailleurs (Visual Studio, IIS, service).
 * - .NET Framework : intercepteur EF6 copié et déclaré dans le .config.
 */
export function DotnetDialog() {
  const { tab, setTab, close } = useDotnet();
  const t = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  return (
    <>
      <div className="help-backdrop" onClick={close} />
      <div className="dotnet-dialog" role="dialog" aria-label={t('dotnet.title')}>
        <header className="dotnet-head">
          <span className="dotnet-badge">
            <Plug size={16} />
          </span>
          <div>
            <h2>{t('dotnet.title')}</h2>
            <p>{t('dotnet.subtitle')}</p>
          </div>
          <div className="spacer" />
          <button className="icon-btn" onClick={close} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </header>
        <nav className="dotnet-tabs" role="tablist">
          {(['launch', 'env', 'ef6'] as DotnetTab[]).map((id) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'active' : ''}
              onClick={() => setTab(id)}
            >
              {id === 'launch' ? (
                <Play size={13} />
              ) : id === 'env' ? (
                <Terminal size={13} />
              ) : (
                <Database size={13} />
              )}
              {t(`dotnet.tabs.${id}`)}
            </button>
          ))}
        </nav>
        <div className="dotnet-body" key={tab}>
          {tab === 'launch' && <LaunchTab />}
          {tab === 'env' && <EnvTab />}
          {tab === 'ef6' && <Ef6Tab />}
        </div>
        <footer className="dotnet-foot">
          <button
            className="help-link"
            onClick={() => {
              close();
              useHelp.getState().show('entity-framework');
            }}
          >
            <BookOpen size={13} />
            {t('dotnet.learnMore')}
          </button>
        </footer>
      </div>
    </>
  );
}

/** Erreur d'une commande, avec la réception activée au besoin. */
async function withIngest<T>(action: () => Promise<T>): Promise<T> {
  if (!(await ensureHttpIngest())) throw { code: 'ingestDisabled' };
  return action();
}

function LaunchTab() {
  const t = useT();
  const path = useSettings((s) => s.profilerPath);
  const [target, setTarget] = useState('');
  const [args, setArgs] = useState('');
  const [withConsole, setWithConsole] = useState(true);
  const [profile, setProfile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [launches, setLaunches] = useState<LaunchSession[]>([]);

  const refresh = useCallback(() => {
    backend
      .dotnetLaunches()
      .then(setLaunches)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  const pick = async (folder: boolean) => {
    const picked = folder ? await backend.pickFolder() : await backend.pickDotnetTarget('app');
    if (picked) setTarget(picked);
  };

  const launch = async () => {
    if (!target.trim()) return setError(new Error(t('dotnet.required')));
    setBusy(true);
    setError(null);
    try {
      const session = await withIngest(() =>
        backend.dotnetLaunch(path, {
          target: target.trim(),
          args: splitArgs(args),
          console: withConsole,
          profile,
        }),
      );
      setLaunches((list) => [...list.filter((l) => l.id !== session.id), session]);
      useViews.getState().toast(t('dotnet.launch.started', { name: session.name }), 'info');
      void openStreamWhenReady(session.source, 60_000);
      if (session.console) void openStreamWhenReady(session.console, 60_000);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const stop = async (id: number) => {
    await backend.dotnetLaunchStop(id).catch(setError);
    refresh();
  };

  const command = [
    'loginu-dotnet run',
    quoteArg(target.trim() || '<app>'),
    withConsole && '--console',
    profile && '--profile',
    ...(args.trim() ? ['--', ...splitArgs(args).map(quoteArg)] : []),
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <p className="dotnet-intro">{t('dotnet.launch.intro')}</p>
      <TargetField
        label={t('dotnet.launch.target')}
        value={target}
        placeholder={t('dotnet.launch.placeholder')}
        onChange={setTarget}
        onPickFile={() => void pick(false)}
        onPickFolder={() => void pick(true)}
      />
      <label className="dotnet-field">
        <span>{t('dotnet.launch.args')}</span>
        <input
          className="input"
          value={args}
          placeholder={t('dotnet.launch.argsPlaceholder')}
          onChange={(e) => setArgs(e.target.value)}
        />
      </label>
      <div className="dotnet-options">
        <Toggle
          on={withConsole}
          onChange={setWithConsole}
          title={t('dotnet.launch.console')}
          hint={t('dotnet.launch.consoleHint')}
        />
        <Toggle
          on={profile}
          onChange={setProfile}
          title={t('dotnet.launch.profile')}
          hint={t('dotnet.launch.profileHint')}
        />
      </div>
      <CommandLine label={t('dotnet.launch.command')} text={command} />
      {!!error && <p className="dotnet-error">{describeError(error, t)}</p>}
      <div className="dotnet-actions">
        <button className="btn primary" disabled={busy} onClick={() => void launch()}>
          <Play size={14} />
          {t('dotnet.launch.start')}
        </button>
      </div>
      {launches.length > 0 && (
        <section className="dotnet-launches">
          <h3>{t('dotnet.launch.running')}</h3>
          <ul>
            {launches.map((l) => (
              <li key={l.id} className={l.running ? 'running' : 'ended'}>
                <div className="what">
                  <span className="name">
                    <span className={`live-dot${l.running ? ' live' : ''}`} />
                    {l.name}
                    {!l.running && <span className="state">{t('dotnet.launch.ended')}</span>}
                  </span>
                  <span className="launch-streams">
                    {[l.source, l.console].filter(Boolean).map((source) => (
                      <button
                        key={source}
                        className="chip"
                        onClick={() => void openStreamWhenReady(source!, 2000)}
                      >
                        {source}
                      </button>
                    ))}
                  </span>
                  {l.message && <pre className="message">{l.message}</pre>}
                </div>
                {l.running && (
                  <button className="btn small" onClick={() => void stop(l.id)}>
                    <Square size={11} />
                    {t('dotnet.launch.stop')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const SHELLS: { value: EnvShell; label: string }[] = [
  { value: 'powershell', label: 'PowerShell' },
  { value: 'cmd', label: 'cmd' },
  { value: 'bash', label: 'bash' },
  { value: 'launchSettings', label: 'launchSettings.json' },
];

function EnvTab() {
  const t = useT();
  const path = useSettings((s) => s.profilerPath);
  const [shell, setShell] = useState<EnvShell>(
    navigator.userAgent.includes('Windows') ? 'powershell' : 'bash',
  );
  const [text, setText] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    withIngest(() => backend.dotnetEnv(path, shell))
      .then((value) => {
        if (cancelled) return;
        setText(value);
        setError(null);
      })
      .catch((e) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
  }, [path, shell]);

  return (
    <>
      <p className="dotnet-intro">{t('dotnet.env.intro')}</p>
      <div className="dotnet-field">
        <span>{t('dotnet.env.shell')}</span>
        <Segmented value={shell} onChange={setShell} options={SHELLS} />
      </div>
      {error ? (
        <p className="dotnet-error">{describeError(error, t)}</p>
      ) : (
        <CommandLine text={text} block />
      )}
      <p className="dotnet-note">{t('dotnet.env.iis')}</p>
    </>
  );
}

function Ef6Tab() {
  const t = useT();
  const path = useSettings((s) => s.profilerPath);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState('');
  const [error, setError] = useState<unknown>(null);

  const pick = async (folder: boolean) => {
    const picked = folder
      ? await backend.pickFolder()
      : await backend.pickDotnetTarget('framework');
    if (picked) setTarget(picked);
  };

  const run = async (action: 'install' | 'uninstall', dryRun = false) => {
    if (!target.trim()) return setError(new Error(t('dotnet.required')));
    setBusy(true);
    setError(null);
    try {
      setReport(await withIngest(() => backend.dotnetEf6(path, action, target.trim(), dryRun)));
    } catch (e) {
      setReport('');
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="dotnet-intro">{t('dotnet.ef6.intro')}</p>
      <TargetField
        label={t('dotnet.ef6.target')}
        value={target}
        placeholder={t('dotnet.ef6.placeholder')}
        onChange={setTarget}
        onPickFile={() => void pick(false)}
        onPickFolder={() => void pick(true)}
      />
      <CommandLine
        label={t('dotnet.launch.command')}
        text={`loginu-dotnet ef6 install ${quoteArg(target.trim() || '<site>')}`}
      />
      {!!error && <p className="dotnet-error">{describeError(error, t)}</p>}
      {report && (
        <pre className="dotnet-report">
          {report.split('\n').map((line, i) => (
            <span key={i}>
              <Check size={12} />
              {line}
            </span>
          ))}
        </pre>
      )}
      <div className="dotnet-actions">
        <button className="btn" disabled={busy} onClick={() => void run('install', true)}>
          <Wand2 size={14} />
          {t('dotnet.ef6.dryRun')}
        </button>
        <button className="btn" disabled={busy} onClick={() => void run('uninstall')}>
          {t('dotnet.ef6.uninstall')}
        </button>
        <button className="btn primary" disabled={busy} onClick={() => void run('install')}>
          <Database size={14} />
          {t('dotnet.ef6.install')}
        </button>
      </div>
      <p className="dotnet-note">{t('dotnet.ef6.note')}</p>
    </>
  );
}

function TargetField(props: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onPickFile: () => void;
  onPickFolder: () => void;
}) {
  const t = useT();
  return (
    <label className="dotnet-field">
      <span>{props.label}</span>
      <div className="dotnet-target">
        <input
          className="input"
          value={props.value}
          placeholder={props.placeholder}
          onChange={(e) => props.onChange(e.target.value)}
          spellCheck={false}
        />
        <button type="button" className="btn small" onClick={props.onPickFile}>
          <FileCode2 size={13} />
          {t('dotnet.launch.file')}
        </button>
        <button type="button" className="btn small" onClick={props.onPickFolder}>
          <FolderOpen size={13} />
          {t('dotnet.launch.folder')}
        </button>
      </div>
    </label>
  );
}

function Toggle(props: {
  on: boolean;
  onChange: (on: boolean) => void;
  title: string;
  hint: string;
}) {
  return (
    <div className="dotnet-toggle">
      <Switch on={props.on} onChange={props.onChange} />
      <div>
        <div>{props.title}</div>
        <div className="desc">{props.hint}</div>
      </div>
    </div>
  );
}

/** Commande ou texte à copier (la commande que Loginu exécute, pour la refaire ailleurs). */
function CommandLine({ label, text, block }: { label?: string; text: string; block?: boolean }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className={`dotnet-command${block ? ' block' : ''}`}>
      {label && <span className="label">{label}</span>}
      <code>{text}</code>
      <button
        className="icon-btn small"
        onClick={copy}
        title={copied ? t('dotnet.env.copied') : t('dotnet.env.copy')}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </div>
  );
}
