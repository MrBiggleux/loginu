import { create } from 'zustand';
import { backend } from '../lib/backend';
import type { DatanukiConnection, DatanukiConnections } from '../lib/types';
import type { SqlConnection } from './settings';

interface DatanukiState {
  /** Connexions lues dans Datanuki (`null` : pas encore lues). */
  list: DatanukiConnections | null;
  loading: boolean;
  /** Relit le fichier de Datanuki (ouverture du dialogue, bouton Actualiser). */
  load: () => Promise<void>;
}

/** Connexions de Datanuki, l'application de bases de données de la même famille. */
export const useDatanuki = create<DatanukiState>()((set, get) => ({
  list: null,
  loading: false,
  async load() {
    if (get().loading) return;
    set({ loading: true });
    try {
      set({ list: await backend.datanukiConnections() });
    } catch {
      set({ list: { found: false, path: '', connections: [] } });
    } finally {
      set({ loading: false });
    }
  },
}));

/** Préfixe des identifiants des connexions de Datanuki parmi celles de Loginu. */
export const DATANUKI_PREFIX = 'datanuki:';

/**
 * Connexion de Datanuki sous la forme d'une connexion de Loginu : l'identifiant est préfixé,
 * et le mot de passe n'est demandé que s'il n'est pas dans le trousseau (`remember`).
 */
export const asSqlConnection = (c: DatanukiConnection): SqlConnection => ({
  id: `${DATANUKI_PREFIX}${c.id}`,
  name: c.name,
  provider: c.provider ?? 'postgres',
  connectionString: c.connectionString,
  remember: c.hasPassword || /Integrated Security=True/i.test(c.connectionString),
  password: '',
  datanuki: { id: c.id, color: c.color, folder: c.folder },
});
