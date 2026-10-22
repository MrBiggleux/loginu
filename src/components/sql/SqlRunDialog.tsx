import {
  GanttChart,
  ClipboardCopy,
  Database,
  Loader2,
  Play,
  Settings2,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { describeError, isEngineError } from '../../i18n/errors';
import { isModKey, modLabel } from '../../lib/shortcuts';
import { tokenizeSql } from '../../lib/sql';
import { modifiesData, parameterKey, parameterNames } from '../../lib/sqlParams';
import { formatCount } from '../../lib/text';
import type { SqlParameter, SqlResult } from '../../lib/types';
import { notify } from '../../store/notifications';
import { useSettings, type SqlConnection } from '../../store/settings';
import { useSettingsDrawer } from '../../store/settingsDrawer';
import { passwordOf, resultsAsTsv, runSql, useSql, useSqlConnections } from '../../store/sql';
import { SQL_PROVIDERS } from '../../lib/sqlProviders';
import { PlanView } from './PlanView';

const MAX_ROWS = [100, 500, 1000, 5000];

/**
 * Exécution d'une requête trouvée dans un log : connexion, requête modifiable, paramètres
 * préremplis avec les valeurs de l'évènement, transaction annulée par défaut, résultats.
 */
export function SqlRunDialog() {
  const draft = useSql((s) => s.draft)!;
  const close = useSql((s) => s.close);
  const connections = useSqlConnections();
  const lastId = useSettings((s) => s.sqlConnectionId);
  const t = useT();
  const [sql, setSql] = useState(draft.sql);
  const [values, setValues] = useState(
    () => new Map(draft.parameters.map((p) => [parameterKey(p.name), p.value])),
  );
  // Choix de l'utilisateur ; sinon la dernière connexion utilisée (les connexions de
  // Datanuki arrivent un instant après l'ouverture), sinon la première.
  const [chosen, setConnectionId] = useState<string | null>(null);
  const connectionId =
    [chosen, lastId].find((id) => connections.some((c) => c.id === id)) ?? connections[0]?.id ?? '';
  const connection = connections.find((c) => c.id === connectionId);
  const own = connections.filter((c) => !c.datanuki);
  const fromDatanuki = connections.filter((c) => c.datanuki);
  const sessionPassword = useSql((s) => (connection ? s.passwords[connection.id] : '') ?? '');
  const [rollback, setRollback] = useState(true);
  const [maxRows, setMaxRows] = useState(500);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SqlResult | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [resultIndex, setResultIndex] = useState(0);
  // Trousseau inaccessible (connexion de Datanuki) : le mot de passe peut être saisi.
  const keyringFailed =
    !!connection?.datanuki && isEngineError(failure) && failure.code === 'keyringFailed';

  // Paramètres de la requête telle que modifiée ; les valeurs saisies sont gardées par nom.
  const names = useMemo(() => parameterNames(sql), [sql]);
  const parameters: SqlParameter[] = names.map((name) => ({
    name,
    value: values.get(parameterKey(name)) ?? '',
  }));
  const writes = useMemo(() => modifiesData(sql), [sql]);
  const positional = useMemo(() => tokenizeSql(sql).some((t) => t.text === '?'), [sql]);

  /** Erreur notée dans le centre de notifications, avec la connexion. */
  const failed = (message: string) =>
    notify({
      kind: 'error',
      source: 'sql',
      text: {
        key: 'notifications.sqlFailed',
        params: { connection: connection?.name ?? '', message },
      },
    });

  /** Exécute la requête, ou demande son plan (`explain`). */
  const run = async (explain?: 'plan' | 'analyze') => {
    if (!connection || busy || !sql.trim()) return;
    setBusy(true);
    setFailure(null);
    useSettings.getState().set({ sqlConnectionId: connection.id });
    try {
      const value = (v: string | null) => (v !== null && /^null$/i.test(v.trim()) ? null : v);
      const result = await runSql(connection, {
        sql,
        parameters: parameters.map((p) => ({ name: p.name, value: value(p.value) })),
        maxRows,
        timeout: 60,
        rollback,
        ...(explain && { explain }),
      });
      setResult(result);
      setResultIndex(0);
      if (result.error) failed(result.error);
    } catch (error) {
      setResult(null);
      setFailure(error);
      failed(describeError(error, t));
    } finally {
      setBusy(false);
    }
  };

  // Ouvert par « Plan » (panneau Détail) : le plan estimé tout de suite, s'il y a une base.
  const autoExplain = useRef(draft.explain && !!connection);
  useEffect(() => {
    if (!autoExplain.current) return;
    autoExplain.current = false;
    void run('plan');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule fois, à l'ouverture
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) close();
      if (e.key === 'Enter' && isModKey(e)) {
        e.preventDefault();
        void run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const set = result?.results?.[resultIndex];
  const rows = set?.rows.length ?? 0;

  return (
    <>
      <div className="help-backdrop" onClick={() => !busy && close()} />
      <div className="sql-dialog" role="dialog" aria-label={t('sql.runTitle')}>
        <header className="dotnet-head">
          <span className="dotnet-badge">
            <Database size={18} />
          </span>
          <div>
            <h2>{t('sql.runTitle')}</h2>
            <p>{t('sql.runHint')}</p>
          </div>
          <div className="spacer" />
          <button className="icon-btn" onClick={close} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </header>

        <div className="sql-dialog-body">
          {connections.length === 0 ? (
            <div className="sql-setup">
              <p>{t('sql.noConnectionRun')}</p>
              <button
                className="btn primary"
                onClick={() => {
                  close();
                  useSettingsDrawer.getState().show('sql');
                }}
              >
                <Settings2 size={14} /> {t('sql.addConnection')}
              </button>
            </div>
          ) : (
            <div className="sql-target">
              <label className="field">
                <span>{t('sql.connection')}</span>
                <select
                  className="select"
                  value={connectionId}
                  onChange={(e) => setConnectionId(e.target.value)}
                >
                  {fromDatanuki.length === 0 ? (
                    own.map((c) => <ConnectionOption key={c.id} connection={c} />)
                  ) : (
                    <>
                      {own.length > 0 && (
                        <optgroup label={t('sql.ownConnections')}>
                          {own.map((c) => (
                            <ConnectionOption key={c.id} connection={c} />
                          ))}
                        </optgroup>
                      )}
                      <optgroup label={t('sql.datanuki.group')}>
                        {fromDatanuki.map((c) => (
                          <ConnectionOption key={c.id} connection={c} />
                        ))}
                      </optgroup>
                    </>
                  )}
                </select>
              </label>
              {connection && (!connection.remember || keyringFailed) && (
                <label className="field">
                  <span>{t('sql.password')}</span>
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    placeholder={t('sql.passwordHint')}
                    value={sessionPassword}
                    onChange={(e) => useSql.getState().setPassword(connection.id, e.target.value)}
                  />
                </label>
              )}
              <button
                className="icon-btn"
                title={t('sql.manage')}
                onClick={() => useSettingsDrawer.getState().show('sql')}
              >
                <Settings2 size={15} />
              </button>
            </div>
          )}

          <label className="field">
            <span>{t('sql.query')}</span>
            <textarea
              className="input sql-editor"
              spellCheck={false}
              rows={Math.min(14, Math.max(4, sql.split('\n').length + 1))}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
            />
          </label>

          {parameters.length > 0 && (
            <div className="sql-parameters">
              <span className="field-label">{t('sql.parameters')}</span>
              {parameters.map((p) => (
                <label key={p.name} className="sql-parameter">
                  <code>{p.name}</code>
                  <input
                    className="input mono"
                    spellCheck={false}
                    placeholder={t('sql.parameterHint')}
                    value={p.value ?? 'NULL'}
                    onChange={(e) =>
                      setValues((m) => new Map(m).set(parameterKey(p.name), e.target.value))
                    }
                  />
                </label>
              ))}
            </div>
          )}
          {positional && <p className="hint">{t('sql.positional')}</p>}

          <div className="sql-options">
            <label className="sql-check">
              <input
                type="checkbox"
                checked={rollback}
                onChange={(e) => setRollback(e.target.checked)}
              />
              <ShieldCheck size={14} />
              {t('sql.rollback')}
            </label>
            <label className="sql-check">
              {t('sql.maxRows')}
              <select
                className="select small"
                value={maxRows}
                onChange={(e) => setMaxRows(Number(e.target.value))}
              >
                {MAX_ROWS.map((n) => (
                  <option key={n} value={n}>
                    {formatCount(n)}
                  </option>
                ))}
              </select>
            </label>
            <div className="spacer" />
            <button
              className="btn"
              disabled={!connection || busy || !sql.trim()}
              title={t('sql.plan.estimatedHint')}
              onClick={() => void run('plan')}
            >
              <GanttChart size={14} /> {t('sql.plan.explain')}
            </button>
            <button
              className={`btn${writes && !rollback ? ' danger' : ''}`}
              disabled={!connection || busy || !sql.trim()}
              title={t('sql.plan.analyzeHint')}
              onClick={() => void run('analyze')}
            >
              <GanttChart size={14} /> {t('sql.plan.analyze')}
            </button>
            <button
              className={`btn primary${writes && !rollback ? ' danger' : ''}`}
              disabled={!connection || busy || !sql.trim()}
              title={`${modLabel(t)} + Entrée`}
              onClick={() => void run()}
            >
              {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
              {writes && !rollback ? t('sql.runWrite') : t('sql.run')}
            </button>
          </div>
          {writes && !rollback && (
            <p className="sql-warning">
              <TriangleAlert size={14} /> {t('sql.writeWarning')}
            </p>
          )}

          {!!failure && <p className="dotnet-error">{describeError(failure, t)}</p>}
          {result?.error && <pre className="sql-error">{result.error}</pre>}
          {result?.plan && !result.error && <PlanView plan={result.plan} />}
          {result && !result.error && !result.plan && (
            <section className="sql-results">
              <header>
                {(result.results?.length ?? 0) > 1 &&
                  result.results!.map((_, i) => (
                    <button
                      key={i}
                      className={`chip${i === resultIndex ? ' active' : ''}`}
                      onClick={() => setResultIndex(i)}
                    >
                      {t('sql.resultSet', { index: i + 1 })}
                    </button>
                  ))}
                <span className="sql-summary">
                  {set
                    ? t('sql.rows', { count: rows }) +
                      (set.truncated ? ` (${t('sql.truncated')})` : '')
                    : t('sql.affected', { count: Math.max(0, result.recordsAffected ?? 0) })}
                  {result.durationMs !== undefined && ` · ${formatCount(result.durationMs)} ms`}
                  {result.rolledBack && ` · ${t('sql.rolledBack')}`}
                </span>
                <div className="spacer" />
                {set && (
                  <button
                    className="btn ghost small"
                    onClick={() =>
                      void navigator.clipboard.writeText(resultsAsTsv(set.columns, set.rows))
                    }
                  >
                    <ClipboardCopy size={13} /> {t('sql.copyResults')}
                  </button>
                )}
              </header>
              {result.messages?.map((m, i) => (
                <p key={i} className="sql-message">
                  {m}
                </p>
              ))}
              {set && (
                <div className="sql-grid">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        {set.columns.map((c, i) => (
                          <th key={i}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {set.rows.map((row, i) => (
                        <tr key={i}>
                          <td className="row-no">{i + 1}</td>
                          {row.map((value, j) => (
                            <td
                              key={j}
                              className={value === null ? 'null' : undefined}
                              title={value ?? 'NULL'}
                            >
                              {value ?? 'NULL'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          {connection && !passwordOf(connection) && result?.error && (
            <p className="hint">{t('sql.passwordMissing')}</p>
          )}
        </div>
      </div>
    </>
  );
}

/** Connexion du sélecteur : nom, dossier (Datanuki) et base. */
function ConnectionOption({ connection: c }: { connection: SqlConnection }) {
  const t = useT();
  const provider = SQL_PROVIDERS.find((p) => p.value === c.provider)?.label;
  const folder = c.datanuki?.folder;
  return (
    <option value={c.id}>
      {folder ? `${folder} / ` : ''}
      {c.name || t('sql.unnamed')} — {provider}
    </option>
  );
}
