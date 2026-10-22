// Bases où exécuter les requêtes des logs : noms affichés et exemples de connexion.

import type { SqlProvider } from './types';

export const SQL_PROVIDERS: { value: SqlProvider; label: string }[] = [
  { value: 'sqlserver', label: 'SQL Server' },
  { value: 'postgres', label: 'PostgreSQL' },
  { value: 'oracle', label: 'Oracle' },
];

/** Exemple de chaîne de connexion ADO.NET pour chaque base (sans mot de passe). */
export const CONNECTION_EXAMPLES: Record<SqlProvider, string> = {
  sqlserver: 'Server=localhost;Database=MaBase;User Id=sa;TrustServerCertificate=True',
  postgres: 'Host=localhost;Port=5432;Database=mabase;Username=postgres',
  oracle: 'Data Source=//localhost:1521/FREEPDB1;User Id=app',
};
