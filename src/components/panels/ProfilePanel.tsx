import { ChevronDown, ChevronRight, Flame, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocale, useT } from '../../i18n';
import { backend } from '../../lib/backend';
import {
  hottestPath,
  matchedShare,
  nodeAt,
  OTHERS,
  pathNames,
  resolveNames,
} from '../../lib/flame';
import { formatDuration } from '../../lib/spans';
import { formatPercent } from '../../lib/text';
import type { EndpointStats, FlameMode, FlameNode, FlameProfile } from '../../lib/types';
import { showTrace } from '../../store/actions';
import { useHelp } from '../../store/help';
import type { Zone } from '../../lib/docking';
import type { ViewTab } from '../../store/views';
import { FlameGraph, type FlameColor } from '../FlameGraph';
import { Segmented } from '../ui';
import { ProfilerMenu } from './ProfilerMenu';
import { useLiveVersion } from '../../hooks/useLiveVersion';

type Tab = 'flame' | 'tree' | 'endpoints';

/**
 * Profil de la vue filtrée : où part le temps sur l'ensemble des requêtes (spans cumulés
 * par chemin d'appel) ou du processeur (piles échantillonnées). Flame graph, arbre
 * d'appels et statistiques par endpoint ; suit les filtres et la période de la vue.
 */
export function ProfilePanel({ tab }: { tab: ViewTab; side: Zone }) {
  const t = useT();
  const locale = useLocale();
  const [mode, setMode] = useState<FlameMode | undefined>(undefined);
  const [view, setView] = useState<Tab>('flame');
  const [color, setColor] = useState<FlameColor>('operation');
  const [search, setSearch] = useState('');
  const profile = useProfile(tab, mode);
  // Zoom mémorisé par noms d'appels : il survit aux mises à jour (flux en direct), qui
  // réordonnent les nœuds.
  const [zoom, setZoom] = useState<string[]>([]);
  const focus = profile ? resolveNames(profile.root, zoom) : '';
  const setFocus = (path: string) => profile && setZoom(pathNames(profile.root, path));

  if (!profile) return null;
  if (!profile.hasSpans && !profile.hasSamples) {
    return (
      <div className="panel-empty centered">
        <Flame size={22} />
        {t('profile.empty')}
        <div className="profile-empty-actions">
          <button className="help-link" onClick={() => useHelp.getState().show('opentelemetry')}>
            {t('trace.setup')}
          </button>
          <ProfilerMenu />
        </div>
      </div>
    );
  }

  const spans = profile.mode === 'spans';
  const format = (value: number) =>
    profile.unit === 'ms'
      ? (formatDuration(String(value), locale) ?? '')
      : t('profile.sampleCount', { count: Math.round(value) });
  const share = matchedShare(profile.root, search);

  return (
    <div className="profile-panel">
      <header className="profile-head">
        <Segmented
          value={view}
          options={[
            { value: 'flame', label: t('profile.flame') },
            { value: 'tree', label: t('profile.tree') },
            ...(spans ? [{ value: 'endpoints' as const, label: t('profile.endpoints') }] : []),
          ]}
          onChange={setView}
        />
        {profile.hasSpans && profile.hasSamples && (
          <Segmented
            value={profile.mode}
            options={[
              { value: 'spans', label: t('profile.modeSpans') },
              { value: 'samples', label: t('profile.modeSamples') },
            ]}
            onChange={(m) => {
              setMode(m);
              setZoom([]);
              if (m === 'samples' && view === 'endpoints') setView('flame');
            }}
          />
        )}
        <div className="profile-search">
          <Search size={13} />
          <input
            className="input"
            value={search}
            placeholder={t('profile.search')}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
          />
          {search && (
            <>
              <span className="share">{formatPercent(share, 1)}</span>
              <button className="icon-btn small" onClick={() => setSearch('')}>
                <X size={12} />
              </button>
            </>
          )}
        </div>
        {spans && view === 'flame' && (
          <Segmented
            value={color}
            options={[
              { value: 'operation', label: t('profile.byOperation') },
              { value: 'service', label: t('profile.byService') },
            ]}
            onChange={setColor}
          />
        )}
        <div className="spacer" />
        <ProfilerMenu />
        <span className="profile-summary">
          {spans
            ? t('profile.summarySpans', {
                traces: profile.traces.toLocaleString(locale),
                spans: profile.items.toLocaleString(locale),
              })
            : t('profile.summarySamples', { count: profile.items.toLocaleString(locale) })}
          {' · '}
          {format(profile.root.total)}
        </span>
      </header>

      {profile.items === 0 ? (
        <div className="panel-empty centered">
          <span>{t('profile.nothing')}</span>
        </div>
      ) : view === 'flame' ? (
        <>
          <Breadcrumb root={profile.root} focus={focus} onFocus={setFocus} />
          <FlameGraph
            root={profile.root}
            focus={focus}
            onFocus={setFocus}
            search={search}
            color={spans ? color : 'service'}
            format={format}
            centiles={spans}
          />
        </>
      ) : view === 'tree' ? (
        <CallTree
          root={profile.root}
          spans={spans}
          search={search}
          format={format}
          onFocus={(path) => {
            setFocus(path);
            setView('flame');
          }}
        />
      ) : (
        <Endpoints
          tab={tab}
          endpoints={profile.endpoints}
          total={profile.endpointCount}
          search={search}
        />
      )}
    </div>
  );
}

/** Profil relu à chaque changement de la vue (filtres, période, nouvelles lignes). */
function useProfile(tab: ViewTab, mode: FlameMode | undefined) {
  const [profile, setProfile] = useState<FlameProfile | null>(null);
  // Calcul coûteux (toutes les piles) : au plus toutes les 3 s pendant un suivi en direct.
  const version = useLiveVersion(tab.generation, tab.dataVersion, 3000);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      backend
        .flame(tab.id, mode)
        .then((p) => !cancelled && setProfile(p))
        .catch(() => {});
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab.id, version, mode]);
  return profile;
}

/** Chemin du nœud zoomé : un clic remonte à ce niveau. */
function Breadcrumb({
  root,
  focus,
  onFocus,
}: {
  root: FlameNode;
  focus: string;
  onFocus: (path: string) => void;
}) {
  const t = useT();
  if (!focus) return <p className="flame-hint">{t('profile.flameHint')}</p>;
  const chain = nodeAt(root, focus);
  const parts = focus.split('.');
  return (
    <nav className="flame-crumbs">
      {chain.map((node, i) => (
        <button key={i} onClick={() => onFocus(parts.slice(0, i).join('.'))}>
          {i === 0 ? t('profile.all') : node.name}
        </button>
      ))}
    </nav>
  );
}

type SortKey = 'total' | 'selfTime' | 'count' | 'p95';

/**
 * Arbre d'appels : les mêmes chemins que le flame graph, en tableau triable. Le chemin le
 * plus coûteux est déplié à l'ouverture.
 */
function CallTree({
  root,
  spans,
  search,
  format,
  onFocus,
}: {
  root: FlameNode;
  spans: boolean;
  search: string;
  format: (value: number) => string;
  onFocus: (path: string) => void;
}) {
  const t = useT();
  const [sort, setSort] = useState<SortKey>('total');
  // Branches dépliées, par noms d'appels (comme le zoom) ; à l'ouverture, le chemin le
  // plus coûteux.
  const hottest = useMemo(
    () => new Set(hottestPath(root).map((path) => keyOf(pathNames(root, path)))),
    [root],
  );
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const open = expanded ?? hottest;
  const rows = useMemo(() => {
    const out: { node: FlameNode; path: string; key: string; depth: number }[] = [];
    const walk = (node: FlameNode, path: string, names: string[], depth: number) => {
      const order = node.children
        .map((child, i) => ({ child, i }))
        .sort((a, b) => b.child[sort] - a.child[sort]);
      for (const { child, i } of order) {
        const childPath = path ? `${path}.${i}` : String(i);
        const childNames = [...names, child.name];
        const key = keyOf(childNames);
        out.push({ node: child, path: childPath, key, depth });
        if (open.has(key)) walk(child, childPath, childNames, depth + 1);
      }
    };
    walk(root, '', [], 0);
    return out;
  }, [root, sort, open]);

  const toggle = (key: string) => {
    const next = new Set(open);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExpanded(next);
  };
  const header = (key: SortKey, label: string) => (
    <th className={`num sortable${sort === key ? ' sorted' : ''}`} onClick={() => setSort(key)}>
      {label}
    </th>
  );

  return (
    <div className="profile-table-scroll">
      <table className="profile-table">
        <thead>
          <tr>
            <th>{t('profile.name')}</th>
            {header('total', t('profile.total'))}
            {header('selfTime', t('profile.self'))}
            {header('count', spans ? t('profile.calls') : t('profile.samples'))}
            {spans && header('p95', 'p95')}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ node, path, key, depth }) => {
            const leaf = node.children.length === 0;
            const lower = search.toLowerCase();
            const matched = !!search && node.name.toLowerCase().includes(lower);
            return (
              <tr key={key} className={matched ? 'match' : ''}>
                <td>
                  <div className="tree-name" style={{ paddingLeft: depth * 14 }}>
                    <button
                      className="icon-btn small"
                      disabled={leaf}
                      onClick={() => toggle(key)}
                      aria-label={open.has(key) ? t('trace.collapse') : t('trace.expand')}
                    >
                      {leaf ? null : open.has(key) ? (
                        <ChevronDown size={12} />
                      ) : (
                        <ChevronRight size={12} />
                      )}
                    </button>
                    <button
                      className={`tree-label${node.name === OTHERS ? ' muted' : ''}`}
                      title={node.name}
                      onClick={() => onFocus(path)}
                    >
                      {node.name}
                    </button>
                    {node.errors > 0 && <span className="error-count">{node.errors}</span>}
                  </div>
                </td>
                <td className="num total">
                  <span className="bar" style={{ width: `${(node.total / root.total) * 100}%` }} />
                  {format(node.total)}
                </td>
                <td className="num">{format(node.selfTime)}</td>
                <td className="num">{node.count.toLocaleString()}</td>
                {spans && <td className="num">{node.p95 > 0 ? format(node.p95) : ''}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type EndpointKey = 'count' | 'mean' | 'p50' | 'p95' | 'max' | 'errors' | 'cost';

/** Statistiques par endpoint ; un clic déplie les requêtes les plus lentes. */
function Endpoints({
  tab,
  endpoints,
  total,
  search,
}: {
  tab: ViewTab;
  endpoints: EndpointStats[];
  /** Nombre d'endpoints : seuls les plus coûteux sont détaillés. */
  total: number;
  search: string;
}) {
  const t = useT();
  const locale = useLocale();
  const [sort, setSort] = useState<EndpointKey>('cost');
  const [open, setOpen] = useState<string | null>(null);
  const ms = (v: number) => formatDuration(String(v), locale) ?? '';
  const value = (e: EndpointStats, key: EndpointKey) =>
    key === 'cost' ? e.mean * e.count : key === 'errors' ? e.errors / e.count : e[key];
  const rows = endpoints
    .filter((e) => !search || e.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => value(b, sort) - value(a, sort));
  const header = (key: EndpointKey, label: string) => (
    <th className={`num sortable${sort === key ? ' sorted' : ''}`} onClick={() => setSort(key)}>
      {label}
    </th>
  );
  const time = (ts: number) =>
    new Date(ts).toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
    });

  return (
    <div className="profile-table-scroll">
      <table className="profile-table">
        <thead>
          <tr>
            <th className="sortable" onClick={() => setSort('cost')}>
              {t('profile.endpoint')}
            </th>
            {header('count', t('profile.calls'))}
            {header('mean', t('profile.mean'))}
            {header('p50', 'p50')}
            {header('p95', 'p95')}
            {header('max', t('profile.max'))}
            {header('errors', t('profile.errors'))}
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <EndpointRow
              key={e.name}
              endpoint={e}
              open={open === e.name}
              onToggle={() => setOpen(open === e.name ? null : e.name)}
              ms={ms}
            >
              {open === e.name &&
                e.slowest.map((s) => (
                  <tr key={`${s.source}:${s.index}`} className="slow-request">
                    <td colSpan={7}>
                      <button
                        className="slow-link"
                        onClick={() => showTrace(tab, { source: s.source, index: s.index })}
                      >
                        <span className="time">{time(s.start)}</span>
                        <span className={`duration${s.error ? ' error' : ''}`}>
                          {ms(s.duration)}
                        </span>
                        <span className="muted">{t('profile.openTrace')}</span>
                      </button>
                    </td>
                  </tr>
                ))}
            </EndpointRow>
          ))}
        </tbody>
      </table>
      {total > endpoints.length && (
        <p className="profile-note">
          {t('profile.moreEndpoints', {
            shown: endpoints.length.toLocaleString(locale),
            total: total.toLocaleString(locale),
          })}
        </p>
      )}
    </div>
  );
}

function EndpointRow({
  endpoint: e,
  open,
  onToggle,
  ms,
  children,
}: {
  endpoint: EndpointStats;
  open: boolean;
  onToggle: () => void;
  ms: (value: number) => string;
  children: React.ReactNode;
}) {
  return (
    <>
      <tr className={`endpoint${open ? ' open' : ''}`} onClick={onToggle}>
        <td>
          <div className="tree-name">
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span className={`op-dot op-${operationClass(e.operation)}`} />
            <span className="tree-label" title={e.name}>
              {e.name}
            </span>
          </div>
        </td>
        <td className="num">{e.count.toLocaleString()}</td>
        <td className="num">{ms(e.mean)}</td>
        <td className="num">{ms(e.p50)}</td>
        <td className="num">{ms(e.p95)}</td>
        <td className="num">{ms(e.max)}</td>
        <td className={`num${e.errors ? ' error' : ''}`}>{formatPercent(e.errors, e.count)}</td>
      </tr>
      {children}
    </>
  );
}

const operationClass = (op: string) =>
  op === 'http' || op === 'db' || op === 'rpc' || op === 'messaging' ? op : 'internal';

/** Clé d'un chemin par noms (séparateur absent des noms). */
const keyOf = (names: string[]) => names.join('\u001f');
