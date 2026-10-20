import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Boxes,
  Check,
  Coffee,
  Copy,
  Cpu,
  Database,
  FileCode2,
  Filter,
  GanttChart,
  Keyboard,
  Lightbulb,
  MonitorCog,
  Network,
  Plug,
  Regex,
  Rocket,
  Search,
  Server,
  SquareTerminal,
  Waypoints,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { backend } from '../../lib/backend';
import { modLabel, SHORTCUTS, shortcutKeys, type ShortcutId } from '../../lib/shortcuts';
import {
  fill,
  helpContent,
  HELP_TOPICS,
  parseInline,
  searchTopics,
  TOPIC_GROUP,
  type HelpBlock,
  type HelpTopicId,
  type HelpValues,
} from '../../help';
import { useDotnet } from '../../store/dotnet';
import { useHelp } from '../../store/help';
import { useSettings } from '../../store/settings';
import { useStreams } from '../../store/streams';

const ICONS: Record<HelpTopicId, LucideIcon> = {
  start: Rocket,
  search: Filter,
  correlate: Waypoints,
  formats: Regex,
  shortcuts: Keyboard,
  server: Server,
  overview: Network,
  serilog: FileCode2,
  mel: SquareTerminal,
  opentelemetry: GanttChart,
  profiler: Cpu,
  'entity-framework': Database,
  nlog: FileCode2,
  log4net: FileCode2,
  java: Coffee,
  'node-python': Workflow,
  syslog: Network,
  journald: SquareTerminal,
  containers: Boxes,
  windows: MonitorCog,
};

/**
 * Valeurs reprises dans les extraits : adresses et ports réglés sur ce poste, ou ceux du
 * serveur Loggy dans l'interface web.
 */
function useHelpValues(): HelpValues {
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

/** Aide : prise en main de Loggy, et guides d'intégration par technologie. */
export function HelpDialog() {
  const { topic, setTopic, close } = useHelp();
  const language = useSettings((s) => s.language);
  const content = helpContent(language);
  const values = useHelpValues();
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchTopics(content, query), [content, query]);
  const body = useRef<HTMLDivElement>(null);
  const page = content.topics[topic];
  const index = HELP_TOPICS.indexOf(topic);
  const t = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  // Nouveau sujet : retour en haut de la page. Accolades obligatoires : un effet ne doit
  // rien renvoyer d'autre qu'une fonction de nettoyage, or `scrollTo` renvoie une promesse
  // dans les Chromium récents (WebView2), que React appelait au changement de sujet suivant.
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [topic]);

  const go = (id: HelpTopicId) => setTopic(id);
  const text = (value: string) => <Inline text={fill(value, values)} onLink={go} />;

  return (
    <>
      <div className="help-backdrop" onClick={close} />
      <div className="help-dialog" role="dialog" aria-label={content.title}>
        <nav className="help-nav">
          <div className="help-search">
            <Search size={14} />
            <input
              autoFocus
              value={query}
              placeholder={content.search}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && results[0] && go(results[0])}
            />
          </div>
          {results.length === 0 && <p className="help-empty">{content.noResults}</p>}
          {(['use', 'integrate'] as const).map((group) => {
            const ids = results.filter((id) => TOPIC_GROUP[id] === group);
            if (!ids.length) return null;
            return (
              <section key={group}>
                <h3>{content.groups[group]}</h3>
                {ids.map((id) => {
                  const Icon = ICONS[id];
                  return (
                    <button
                      key={id}
                      className={`help-topic${id === topic ? ' active' : ''}`}
                      onClick={() => go(id)}
                      title={content.topics[id].summary}
                    >
                      <Icon size={14} />
                      <span>{content.topics[id].title}</span>
                    </button>
                  );
                })}
              </section>
            );
          })}
        </nav>

        <article className="help-body" ref={body}>
          <header className="help-head">
            <BookOpen size={15} />
            <span>{content.groups[TOPIC_GROUP[topic]]}</span>
            <div className="spacer" />
            <button className="icon-btn" onClick={close} aria-label={t('common.close')}>
              <X size={16} />
            </button>
          </header>
          {/* Clé = sujet : la page apparaît en fondu à chaque changement. */}
          <div className="help-page" key={topic}>
            <h2>{page.title}</h2>
            <p className="lead">{text(page.summary)}</p>
            {page.blocks.map((block, i) => (
              <Block key={i} block={block} text={text} values={values} />
            ))}
            <footer className="help-pager">
              {index > 0 && (
                <button className="btn ghost" onClick={() => go(HELP_TOPICS[index - 1])}>
                  <ArrowLeft size={14} />
                  {content.topics[HELP_TOPICS[index - 1]].title}
                </button>
              )}
              <div className="spacer" />
              {index < HELP_TOPICS.length - 1 && (
                <button className="btn ghost" onClick={() => go(HELP_TOPICS[index + 1])}>
                  {content.topics[HELP_TOPICS[index + 1]].title}
                  <ArrowRight size={14} />
                </button>
              )}
            </footer>
          </div>
        </article>
      </div>
    </>
  );
}

function Block({
  block,
  text,
  values,
}: {
  block: HelpBlock;
  text: (value: string) => React.JSX.Element;
  values: HelpValues;
}) {
  switch (block.type) {
    case 'p':
      return <p>{text(block.text)}</p>;
    case 'h':
      return <h3>{text(block.text)}</h3>;
    case 'list':
      return (
        <ul>
          {block.items.map((item, i) => (
            <li key={i}>{text(item)}</li>
          ))}
        </ul>
      );
    case 'steps':
      return (
        <ol className="help-steps">
          {block.items.map((item, i) => (
            <li key={i}>{text(item)}</li>
          ))}
        </ol>
      );
    case 'tip':
      return (
        <aside className="help-tip">
          <Lightbulb size={15} />
          <div>{text(block.text)}</div>
        </aside>
      );
    case 'code':
      return <CodeBlock code={fill(block.code, values)} title={block.title} />;
    case 'action':
      return (
        <p className="help-action">
          <button
            className="btn primary"
            onClick={() => {
              useHelp.getState().close();
              useDotnet.getState().show(block.tab);
            }}
          >
            <Plug size={14} />
            {block.label}
          </button>
        </p>
      );
    case 'table':
      return (
        <table className="help-table">
          <thead>
            <tr>
              {block.head.map((h) => (
                <th key={h}>{text(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{text(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'shortcuts':
      return <ShortcutTable values={values} />;
  }
}

/** Extrait à copier, avec retour visuel « Copié ». */
function CodeBlock({ code, title }: { code: string; title?: string }) {
  const language = useSettings((s) => s.language);
  const content = helpContent(language);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <figure className="help-code">
      <figcaption>
        <span>{title}</span>
        <button
          className={`help-copy${copied ? ' done' : ''}`}
          onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? content.copied : content.copy}
        </button>
      </figcaption>
      <pre>
        <code>{code}</code>
      </pre>
    </figure>
  );
}

/** Raccourcis de `lib/shortcuts.ts` (touches du système), puis ceux de l'aide. */
function ShortcutTable({ values }: { values: HelpValues }) {
  const language = useSettings((s) => s.language);
  const { shortcuts } = helpContent(language);
  const t = useT();
  const ids = Object.keys(SHORTCUTS) as ShortcutId[];
  const keys = (list: string[]) => (
    <span className="keys">
      {list.map((k, i) => (
        <kbd key={i} className="kbd">
          {k}
        </kbd>
      ))}
    </span>
  );
  return (
    <table className="help-table">
      <thead>
        <tr>
          <th>{shortcuts.head[0]}</th>
          <th>{shortcuts.head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {ids.map((id) => (
          <tr key={id}>
            <td>{shortcuts[id]}</td>
            <td>{keys(shortcutKeys(id, t))}</td>
          </tr>
        ))}
        <tr>
          <td>{shortcuts.help}</td>
          <td>{keys(['F1'])}</td>
        </tr>
        {shortcuts.extra.map(([action, combo]) => (
          <tr key={action}>
            <td>{action}</td>
            <td>{fill(combo, values)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Texte avec `code`, **gras** et [liens](#sujet) vers d'autres sujets de l'aide. */
function Inline({ text, onLink }: { text: string; onLink: (topic: HelpTopicId) => void }) {
  return (
    <>
      {parseInline(text).map((part, i) => {
        switch (part.kind) {
          case 'code':
            return <code key={i}>{part.text}</code>;
          case 'bold':
            return <strong key={i}>{part.text}</strong>;
          case 'link':
            return (
              <button key={i} className="help-link" onClick={() => onLink(part.topic)}>
                {part.text}
              </button>
            );
          default:
            return part.text;
        }
      })}
    </>
  );
}
