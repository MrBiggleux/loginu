import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { backend } from '../lib/backend';
import type { SqlParameter, SqlRequest, SqlResult } from '../lib/types';
import { asSqlConnection, useDatanuki } from './datanuki';
import { useSettings, type SqlConnection } from './settings';

/** Requête à exécuter, ouverte depuis le panneau Détail. */
export interface SqlDraft {
  sql: string;
  parameters: SqlParameter[];
  /** Ouvert par « Plan » : le plan estimé est demandé dès l'ouverture. */
  explain?: boolean;
}

interface SqlState {
  /** Mots de passe saisis pendant la session (non mémorisés), par connexion. */
  passwords: Record<string, string>;
  draft: SqlDraft | null;
  open: (draft: SqlDraft) => void;
  close: () => void;
  setPassword: (id: string, password: string) => void;
}

/** Exécution des requêtes SQL des logs : dialogue ouvert, mots de passe de la session. */
export const useSql = create<SqlState>()((set) => ({
  passwords: {},
  draft: null,
  open: (draft) => set({ draft }),
  close: () => set({ draft: null }),
  setPassword: (id, password) => set((s) => ({ passwords: { ...s.passwords, [id]: password } })),
}));

/** Mot de passe d'une connexion : mémorisé dans les réglages, ou saisi pendant la session. */
export const passwordOf = (connection: SqlConnection) =>
  connection.remember ? connection.password : (useSql.getState().passwords[connection.id] ?? '');

/** Exécute une requête (ou essaie la connexion) par le compagnon .NET. */
export function runSql(
  connection: SqlConnection,
  request: Omit<SqlRequest, 'provider' | 'connectionString' | 'password'>,
): Promise<SqlResult> {
  const password = passwordOf(connection);
  return backend.sqlExecute(useSettings.getState().profilerPath, {
    ...request,
    provider: connection.provider,
    connectionString: connection.connectionString,
    ...(connection.datanuki && { datanuki: connection.datanuki.id }),
    ...(password ? { password } : {}),
  });
}

/**
 * Connexions où exécuter une requête : celles de Loginu, puis celles de Datanuki (si le
 * réglage le permet ; seulement les bases que le compagnon .NET sait interroger).
 */
export function useSqlConnections(): SqlConnection[] {
  const own = useSettings((s) => s.sqlConnections);
  const enabled = useSettings((s) => s.datanukiConnections) && backend.kind !== 'server';
  const list = useDatanuki((s) => s.list);
  useEffect(() => {
    if (enabled && !list) void useDatanuki.getState().load();
  }, [enabled, list]);
  return useMemo(
    () =>
      enabled && list
        ? [...own, ...list.connections.filter((c) => c.provider).map(asSqlConnection)]
        : own,
    [own, enabled, list],
  );
}

/** Résultats au format tableur (tabulations), en-tête compris ; NULL : cellule vide. */
export const resultsAsTsv = (columns: string[], rows: (string | null)[][]) =>
  [columns, ...rows]
    .map((row) => row.map((v) => (v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n');
