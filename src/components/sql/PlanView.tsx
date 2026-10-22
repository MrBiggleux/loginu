import {
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Code2,
  Flame,
  TriangleAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { hottest, MISESTIMATE, planMetric, planRows, prettyRaw } from '../../lib/sqlPlan';
import { formatCount } from '../../lib/text';
import type { ExecutionPlan } from '../../lib/types';

const number = (n: number | undefined, digits = 0) =>
  n === undefined
    ? '—'
    : n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? Math.max(digits, 2) : digits });

/**
 * Plan d'exécution (Explain) : arbre des opérations, barre de la part propre de chacune
 * (temps réel s'il est connu, sinon coût estimé), point chaud, estimations très éloignées
 * de la réalité, alertes de la base. Un clic sur une opération montre ses conditions ; le
 * plan brut (JSON, XML ou texte) se copie pour un autre outil.
 */
export function PlanView({ plan }: { plan: ExecutionPlan }) {
  const t = useT();
  const metric = planMetric(plan);
  const [folded, setFolded] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);
  const [raw, setRaw] = useState(plan.nodes.length === 0);
  const rows = useMemo(() => planRows(plan, metric, folded), [plan, metric, folded]);
  const hot = useMemo(() => hottest(planRows(plan, metric)), [plan, metric]);
  const actual = plan.nodes.some((n) => n.actualRows !== undefined);
  const chosenRow = rows.find((r) => r.node.id === selected);
  const chosen = chosenRow?.node;
  const toggle = (id: number) =>
    setFolded((f) => {
      const next = new Set(f);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section className="sql-plan">
      <header>
        <span className="sql-summary">
          {actual ? t('sql.plan.actual') : t('sql.plan.estimated')}
          {plan.planningMs !== undefined &&
            ` · ${t('sql.plan.planning', { ms: number(plan.planningMs, 2) })}`}
          {plan.executionMs !== undefined &&
            ` · ${t('sql.plan.execution', { ms: number(plan.executionMs, 2) })}`}
          {` · ${t('sql.plan.operations', { count: plan.nodes.length })}`}
        </span>
        <div className="spacer" />
        {plan.nodes.length > 0 && (
          <button className={`btn ghost small${raw ? ' active' : ''}`} onClick={() => setRaw(!raw)}>
            <Code2 size={13} /> {t('sql.plan.raw')}
          </button>
        )}
        <button
          className="btn ghost small"
          onClick={() => void navigator.clipboard.writeText(prettyRaw(plan))}
        >
          <ClipboardCopy size={13} /> {t('sql.plan.copy')}
        </button>
      </header>
      {plan.warnings.length > 0 && (
        <ul className="sql-plan-warnings">
          {plan.warnings.map((w) => (
            <li key={w}>
              <TriangleAlert size={13} /> {w}
            </li>
          ))}
        </ul>
      )}
      {raw ? (
        <pre className="sql-plan-raw">{prettyRaw(plan)}</pre>
      ) : (
        <div className="sql-plan-grid" role="tree">
          <div className="sql-plan-head" aria-hidden>
            <span>{t('sql.plan.operation')}</span>
            <span>{metric === 'time' ? t('sql.plan.selfTime') : t('sql.plan.selfCost')}</span>
            <span>{t('sql.plan.rows')}</span>
            <span>{metric === 'time' ? t('sql.plan.time') : t('sql.plan.cost')}</span>
          </div>
          {rows.map((r, i) => {
            const n = r.node;
            const tone = r.share >= 0.5 ? 'hot' : r.share >= 0.2 ? 'warm' : '';
            return (
              <div
                key={n.id}
                role="treeitem"
                aria-level={r.depth + 1}
                aria-expanded={r.hasChildren ? !folded.has(n.id) : undefined}
                aria-selected={selected === n.id}
                className={`sql-plan-row${selected === n.id ? ' selected' : ''}`}
                style={{ animationDelay: `${Math.min(i, 20) * 15}ms` }}
                onClick={() => setSelected(selected === n.id ? null : n.id)}
              >
                <span className="op" style={{ paddingLeft: r.depth * 16 }}>
                  {r.hasChildren ? (
                    <button
                      className="fold"
                      aria-label={folded.has(n.id) ? t('sql.plan.expand') : t('sql.plan.collapse')}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(n.id);
                      }}
                    >
                      {folded.has(n.id) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    </button>
                  ) : (
                    <span className="fold" />
                  )}
                  {hot === n.id && (
                    <Flame size={13} className="hot-icon" aria-label={t('sql.plan.hottest')} />
                  )}
                  <span className="name">{n.operation}</span>
                  {n.object && <span className="object">{n.object}</span>}
                  {(n.warnings.length > 0 || (r.misestimate ?? 0) >= MISESTIMATE) && (
                    <span
                      className="warn-icon"
                      data-tip={[
                        ...n.warnings,
                        ...((r.misestimate ?? 0) >= MISESTIMATE
                          ? [t('sql.plan.misestimate', { factor: Math.round(r.misestimate!) })]
                          : []),
                      ].join('\n')}
                    >
                      <TriangleAlert size={12} />
                    </span>
                  )}
                </span>
                <span className={`share ${tone}`}>
                  <span className="bar" style={{ width: `${Math.max(2, r.share * 100)}%` }} />
                  <span className="value">{Math.round(r.share * 100)} %</span>
                </span>
                <span className="rows">
                  {actual ? (
                    <>
                      {number(n.actualRows)}
                      <small> / {number(n.estimatedRows)}</small>
                    </>
                  ) : (
                    number(n.estimatedRows)
                  )}
                </span>
                <span className="metric">
                  {metric === 'time' ? `${number(n.actualMs, 2)} ms` : number(n.cost, 2)}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {chosen && !raw && (
        <div className="sql-plan-detail">
          <h5>
            {chosen.operation}
            {chosen.object && <span className="object"> · {chosen.object}</span>}
          </h5>
          {chosen.detail && <pre>{chosen.detail}</pre>}
          <dl>
            {chosen.estimatedRows !== undefined && (
              <>
                <dt>{t('sql.plan.estimatedRows')}</dt>
                <dd>{number(chosen.estimatedRows)}</dd>
              </>
            )}
            {chosen.actualRows !== undefined && (
              <>
                <dt>{t('sql.plan.actualRows')}</dt>
                <dd>{number(chosen.actualRows)}</dd>
              </>
            )}
            {chosen.loops !== undefined && (
              <>
                <dt>{t('sql.plan.loops')}</dt>
                <dd>{formatCount(chosen.loops)}</dd>
              </>
            )}
            {chosen.cost !== undefined && (
              <>
                <dt>{t('sql.plan.cost')}</dt>
                <dd>{number(chosen.cost, 2)}</dd>
              </>
            )}
            {Object.entries(chosen.extra).map(([k, v]) => (
              <span key={k} className="extra">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </span>
            ))}
          </dl>
          {(chosenRow?.misestimate ?? 0) >= MISESTIMATE && (
            <p className="sql-warning">
              <TriangleAlert size={13} />{' '}
              {t('sql.plan.misestimate', { factor: Math.round(chosenRow!.misestimate!) })}
            </p>
          )}
          {chosen.warnings.map((w) => (
            <p key={w} className="sql-warning">
              <TriangleAlert size={13} /> {w}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
