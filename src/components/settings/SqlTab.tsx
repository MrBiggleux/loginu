import {
  CircleCheck,
  CircleX,
  Database,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import { backend } from '../../lib/backend';
import { uid } from '../../lib/text';
import type { DatanukiConnection } from '../../lib/types';
import { CONNECTION_EXAMPLES, SQL_PROVIDERS } from '../../lib/sqlProviders';
import { asSqlConnection, useDatanuki } from '../../store/datanuki';
import { useHelp } from '../../store/help';
import { useSettings, type SqlConnection } from '../../store/settings';
import { runSql, useSql } from '../../store/sql';
import { Segmented, Switch } from '../ui';

/** Réglages → Bases de données : connexions où exécuter les requêtes trouvées dans les logs. */
export function SqlTab() {
  const connections = useSettings((s) => s.sqlConnections);
  const set = useSettings((s) => s.set);
  const t = useT();
  const [editing, setEditing] = useState<string | null>(connections[0]?.id ?? null);

  const add = () => {
    const connection: SqlConnection = {
      id: uid(),
      name: t('sql.newConnection', { count: connections.length + 1 }),
      provider: 'sqlserver',
      connectionString: '',
      remember: false,
      password: '',
    };
    set({ sqlConnections: [...connections, connection] });
    setEditing(connection.id);
  };

  return (
    <>
      <section className="section">
        <h3>{t('sql.settingsTitle')}</h3>
        <p className="hint">
          {t('sql.settingsHint')}{' '}
          <button className="help-link" onClick={() => useHelp.getState().show('sql')}>
            {t('sql.learnMore')}
          </button>
        </p>
        {backend.kind === 'server' && <p className="hint">{t('errors.sqlUnavailable')}</p>}
        <div className="sql-connections">
          {connections.map((c) => (
            <ConnectionCard
              key={c.id}
              connection={c}
              open={editing === c.id}
              onToggle={() => setEditing(editing === c.id ? null : c.id)}
            />
          ))}
          {connections.length === 0 && (
            <p className="sql-empty">
              <Database size={16} /> {t('sql.noConnection')}
            </p>
          )}
        </div>
        <div className="form-actions">
          <button className="btn small" onClick={add}>
            <Plus size={13} /> {t('sql.addConnection')}
          </button>
        </div>
      </section>
      {backend.kind !== 'server' && <DatanukiSection />}
    </>
  );
}

/**
 * Connexions enregistrées dans Datanuki : proposées pour exécuter les requêtes, en lecture
 * seule (on les modifie dans Datanuki) ; leurs mots de passe restent dans le trousseau.
 */
function DatanukiSection() {
  const t = useT();
  const enabled = useSettings((s) => s.datanukiConnections);
  const list = useDatanuki((s) => s.list);
  const loading = useDatanuki((s) => s.loading);
  useEffect(() => {
    if (enabled && !list) void useDatanuki.getState().load();
  }, [enabled, list]);

  return (
    <section className="section datanuki-section">
      <div className="datanuki-head">
        <img src="/datanuki.svg" alt="" />
        <h3>{t('sql.datanuki.title')}</h3>
        <div className="spacer" />
        {enabled && (
          <button
            className="icon-btn small"
            title={t('sql.datanuki.refresh')}
            disabled={loading}
            onClick={() => void useDatanuki.getState().load()}
          >
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
          </button>
        )}
        <Switch
          on={enabled}
          label={t('sql.datanuki.enable')}
          onChange={(datanukiConnections) => useSettings.getState().set({ datanukiConnections })}
        />
      </div>
      <p className="hint">{t('sql.datanuki.hint')}</p>
      {enabled && list && !list.found && (
        <p className="sql-empty">
          <Database size={16} /> {t('sql.datanuki.notFound')}
        </p>
      )}
      {enabled && list?.found && list.connections.length === 0 && (
        <p className="sql-empty">
          <Database size={16} /> {t('sql.datanuki.empty')}
        </p>
      )}
      {enabled && list && list.connections.length > 0 && (
        <ul className="datanuki-connections">
          {list.connections.map((c) => (
            <DatanukiItem key={c.id} connection={c} />
          ))}
        </ul>
      )}
      {enabled && list?.found && <p className="datanuki-path">{list.path}</p>}
    </section>
  );
}

/** Noms des bases de Datanuki que Loginu n'exécute pas. */
const DATANUKI_KINDS: Record<string, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  sqlite: 'SQLite',
  duckdb: 'DuckDB',
};

function DatanukiItem({ connection: c }: { connection: DatanukiConnection }) {
  const t = useT();
  const provider =
    SQL_PROVIDERS.find((p) => p.value === c.provider)?.label ?? DATANUKI_KINDS[c.kind] ?? c.kind;
  const connection = asSqlConnection(c);
  return (
    <li
      className={`datanuki-connection${c.provider ? '' : ' unsupported'}`}
      style={{ '--dot': c.color ? `var(--tg-${c.color})` : 'transparent' } as CSSProperties}
    >
      <div className="datanuki-connection-head">
        <span className="dot" aria-hidden />
        <span className="name">
          {c.folder && <span className="folder">{c.folder} /</span>} {c.name}
        </span>
        <span className="chip">{provider}</span>
        {c.provider && connection.remember && (
          <span className="chip" title={t('sql.datanuki.keyringHint')}>
            <KeyRound size={11} /> {t('sql.datanuki.keyring')}
          </span>
        )}
      </div>
      {c.provider ? (
        <>
          <code className="datanuki-string">{c.connectionString}</code>
          <div className="sql-connection-actions">
            <ConnectionTest connection={connection} />
          </div>
        </>
      ) : (
        <p className="hint">{t('sql.datanuki.unsupported', { kind: provider })}</p>
      )}
    </li>
  );
}

function ConnectionCard({
  connection: c,
  open,
  onToggle,
}: {
  connection: SqlConnection;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const sessionPassword = useSql((s) => s.passwords[c.id] ?? '');
  const update = (patch: Partial<SqlConnection>) => {
    const { sqlConnections } = useSettings.getState();
    useSettings.getState().set({
      sqlConnections: sqlConnections.map((x) => (x.id === c.id ? { ...x, ...patch } : x)),
    });
  };
  const remove = () => {
    const { sqlConnections } = useSettings.getState();
    useSettings.getState().set({ sqlConnections: sqlConnections.filter((x) => x.id !== c.id) });
  };
  const provider = SQL_PROVIDERS.find((p) => p.value === c.provider)?.label ?? c.provider;

  return (
    <div className={`sql-connection${open ? ' open' : ''}`}>
      <button className="sql-connection-head" onClick={onToggle} aria-expanded={open}>
        <Database size={14} />
        <span className="name">{c.name || t('sql.unnamed')}</span>
        <span className="chip">{provider}</span>
      </button>
      {open && (
        <div className="sql-connection-body">
          <label className="field">
            <span>{t('common.name')}</span>
            <input
              className="input"
              value={c.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <div className="field">
            <span>{t('sql.provider')}</span>
            <Segmented
              value={c.provider}
              options={SQL_PROVIDERS}
              onChange={(provider) => update({ provider })}
            />
          </div>
          <label className="field">
            <span>{t('sql.connectionString')}</span>
            <input
              className="input mono"
              spellCheck={false}
              placeholder={CONNECTION_EXAMPLES[c.provider]}
              value={c.connectionString}
              onChange={(e) => update({ connectionString: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('sql.password')}</span>
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={t('sql.passwordHint')}
              value={c.remember ? c.password : sessionPassword}
              onChange={(e) =>
                c.remember
                  ? update({ password: e.target.value })
                  : useSql.getState().setPassword(c.id, e.target.value)
              }
            />
          </label>
          <label className="sql-remember">
            <Switch
              on={c.remember}
              label={t('sql.remember')}
              onChange={(remember) =>
                // Mémorisé : le mot de passe de la session passe dans les réglages ; oublié :
                // il reste pour la session et quitte les réglages.
                remember
                  ? update({ remember, password: sessionPassword })
                  : (useSql.getState().setPassword(c.id, c.password),
                    update({ remember, password: '' }))
              }
            />
            <span>
              {t('sql.remember')}
              <small>{t('sql.rememberHint')}</small>
            </span>
          </label>
          <div className="sql-connection-actions">
            <ConnectionTest
              // Un changement de la connexion efface le résultat du dernier essai.
              key={`${c.provider}|${c.connectionString}|${c.remember}`}
              connection={c}
            />
            <div className="spacer" />
            <button className="btn ghost small danger" onClick={remove}>
              <Trash2 size={13} /> {t('common.delete')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Bouton « Tester » et son résultat (version du serveur, ou erreur). */
function ConnectionTest({ connection: c }: { connection: SqlConnection }) {
  const t = useT();
  const [test, setTest] = useState<{ ok: boolean; text: string } | 'busy' | null>(null);
  const runTest = async () => {
    setTest('busy');
    try {
      const result = await runSql(c, {
        sql: '',
        parameters: [],
        maxRows: 1,
        timeout: 15,
        rollback: false,
        test: true,
      });
      setTest(
        result.error
          ? { ok: false, text: result.error }
          : {
              ok: true,
              text: t('sql.testOk', {
                version: result.serverVersion ?? '?',
                database: result.database ?? '',
              }),
            },
      );
    } catch (error) {
      setTest({ ok: false, text: describeError(error, t) });
    }
  };

  return (
    <>
      <button
        className="btn small"
        disabled={!c.connectionString.trim() || test === 'busy'}
        onClick={() => void runTest()}
      >
        {test === 'busy' ? <Loader2 size={13} className="spin" /> : <CircleCheck size={13} />}
        {t('sql.test')}
      </button>
      {test && test !== 'busy' && (
        <span className={`sql-test ${test.ok ? 'ok' : 'error'}`}>
          {test.ok ? <CircleCheck size={13} /> : <CircleX size={13} />}
          {test.text}
        </span>
      )}
    </>
  );
}
