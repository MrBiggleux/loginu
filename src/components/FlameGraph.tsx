import { useMemo, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { useWidth } from '../hooks/useWidth';
import {
  flameLayout,
  nameMatches,
  nodeAt,
  OTHERS,
  serviceColor,
  type FlameRect,
} from '../lib/flame';
import { formatPercent } from '../lib/text';
import type { FlameNode } from '../lib/types';

const ROW = 22;
/** Largeur minimale d'un nœud affiché, en pixels. */
const MIN_PX = 1.5;
/** Largeur à partir de laquelle le nom s'écrit dans le rectangle. */
const LABEL_PX = 36;
/** Couleurs de sources (`--source-1` à `--source-6`), pour les services et les espaces de noms. */
const SOURCE_COLORS = 6;

/** Couleur des rectangles : type d'opération (HTTP, SQL…) ou service / espace de noms. */
export type FlameColor = 'operation' | 'service';

interface Props {
  root: FlameNode;
  /** Chemin du nœud zoomé (`""` : la racine). */
  focus: string;
  onFocus: (path: string) => void;
  search: string;
  color: FlameColor;
  /** Valeur lisible : durée ou nombre d'échantillons. */
  format: (value: number) => string;
  /** Spans : durées p50 / p95 dans l'infobulle. */
  centiles: boolean;
}

/**
 * Flame graph : chaque rectangle est un chemin d'appel, sa largeur son temps total ; la
 * racine en haut, les appels en dessous. Un clic zoome sur un nœud (ses ancêtres restent
 * en haut, pour remonter) ; la recherche met en évidence les nœuds dont le nom correspond.
 * Les rectangles gardent leur clé d'un zoom à l'autre : la transition CSS de leur position
 * et de leur largeur anime le zoom.
 *
 * Réutilisable : profil des traces (spans) comme profil CPU (piles échantillonnées).
 */
export function FlameGraph({ root, focus, onFocus, search, color, format, centiles }: Props) {
  const t = useT();
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const width = useWidth(element);
  const [hover, setHover] = useState<{ rect: FlameRect; x: number; y: number } | null>(null);
  const rects = useMemo(
    () => (width > 0 ? flameLayout(root, focus, MIN_PX / width) : []),
    [root, focus, width],
  );
  const depth = rects.reduce((max, r) => Math.max(max, r.depth), 0) + 1;
  const focused = nodeAt(root, focus).length - 1;

  return (
    <div className="flame-scroll" ref={setElement} onMouseLeave={() => setHover(null)}>
      <div className="flame" style={{ height: depth * ROW }}>
        {rects.map((r) => {
          const px = r.width * width;
          const matched = nameMatches(r.node, search);
          const classes = [
            'flame-node',
            colorClass(r.node, color),
            r.depth < focused ? 'ancestor' : '',
            r.depth === focused && focus ? 'focused' : '',
            search ? (matched ? 'match' : 'dim') : '',
            r.node.errors > 0 ? 'has-errors' : '',
            r.node.name === OTHERS ? 'others' : '',
          ];
          const style: CSSProperties & Record<'--c', string> = {
            left: `${r.x * 100}%`,
            width: `${r.width * 100}%`,
            top: r.depth * ROW,
            '--c':
              color === 'service' || !r.node.operation
                ? `var(--source-${serviceColor(groupOf(r.node), SOURCE_COLORS) + 1})`
                : '',
          };
          return (
            <button
              key={r.path || 'root'}
              className={classes.filter(Boolean).join(' ')}
              style={style}
              onClick={() => onFocus(r.path === focus ? parentOf(r.path) : r.path)}
              onMouseMove={(e) => setHover({ rect: r, x: e.clientX, y: e.clientY })}
            >
              {px >= LABEL_PX && (
                <span>
                  {r.depth === 0 ? `${t('profile.all')} · ${format(r.node.total)}` : r.node.name}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {hover && (
        <FlameTip
          rect={hover.rect}
          x={hover.x}
          y={hover.y}
          rootTotal={root.total}
          format={format}
          centiles={centiles}
        />
      )}
    </div>
  );
}

/** Chemin du parent : un clic sur le nœud zoomé remonte d'un cran. */
const parentOf = (path: string) => path.split('.').slice(0, -1).join('.');

/** Spans : le service ; piles : l'espace de noms (`Acme.Orders.OrderService.Load` → `Acme.Orders`). */
function groupOf(node: FlameNode) {
  if (node.service) return node.service;
  const name = node.name.replace(/\(.*$/, '');
  const parts = name.split(/[.:!/]/);
  return parts.length > 2 ? parts.slice(0, -2).join('.') : (parts[0] ?? name);
}

function colorClass(node: FlameNode, color: FlameColor) {
  if (color === 'service' || !node.operation) return 'by-service';
  const op = node.operation;
  return `op-${op === 'http' || op === 'db' || op === 'rpc' || op === 'messaging' ? op : 'internal'}`;
}

function FlameTip({
  rect,
  x,
  y,
  rootTotal,
  format,
  centiles,
}: {
  rect: FlameRect;
  x: number;
  y: number;
  rootTotal: number;
  format: (value: number) => string;
  centiles: boolean;
}) {
  const t = useT();
  const n = rect.node;
  // Près du bord droit ou bas de la fenêtre : la carte passe de l'autre côté du pointeur.
  const left = x + 280 > window.innerWidth ? x - 276 : x + 14;
  const top = y + 150 > window.innerHeight ? y - 140 : y + 14;
  return (
    <div className="flame-tip" style={{ left, top }}>
      <strong>{n.name || t('profile.all')}</strong>
      {n.service && <span className="muted">{n.service}</span>}
      <dl>
        <dt>{t('profile.total')}</dt>
        <dd>
          {format(n.total)} <em>{formatPercent(n.total, rootTotal)}</em>
        </dd>
        <dt>{t('profile.self')}</dt>
        <dd>{format(n.selfTime)}</dd>
        <dt>{centiles ? t('profile.calls') : t('profile.samples')}</dt>
        <dd>{n.count.toLocaleString()}</dd>
        {centiles && n.count > 0 && n.p95 > 0 && (
          <>
            <dt>p50 / p95</dt>
            <dd>
              {format(n.p50)} / {format(n.p95)}
            </dd>
          </>
        )}
        {n.errors > 0 && (
          <>
            <dt>{t('profile.errors')}</dt>
            <dd className="error">{n.errors.toLocaleString()}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
