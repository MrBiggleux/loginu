import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  BUILTIN_PROFILES,
  DEFAULT_RULES,
  RULES_ADDED_IN,
  type ParserProfile,
} from '../lib/presets';
import type { FormatRule } from '../lib/rules';
import { SPAN_COLUMNS } from '../lib/spans';
import { systemLanguage, type Language } from '../i18n/languages';
import { fr } from '../i18n/locales/fr';
import { DEFAULT_LOCAL_URL, DEFAULT_MODELS } from '../lib/assist';
import type { AiService } from '../lib/types';
import { orderColumns } from '../lib/columnOrder';
import { DEFAULT_THEMES } from '../lib/themes';
import type { SqlProvider } from '../lib/types';

/** Base de données où exécuter les requêtes trouvées dans les logs (Réglages → Bases). */
export interface SqlConnection {
  id: string;
  name: string;
  provider: SqlProvider;
  /** Chaîne de connexion ADO.NET, sans le mot de passe. */
  connectionString: string;
  /** Mémoriser le mot de passe (en clair, dans les réglages de ce poste). */
  remember: boolean;
  /** Mot de passe mémorisé (`remember`), sinon vide : demandé une fois par session. */
  password: string;
  /**
   * Connexion lue dans Datanuki (jamais enregistrée dans les réglages de Loginu) : son
   * mot de passe reste dans le trousseau du système, lu au moment d'exécuter.
   */
  datanuki?: { id: string; color: string | null; folder: string | null };
}

/** Noms usuels des identifiants de corrélation (log4net, ASP.NET, OpenTelemetry…). */
export const DEFAULT_CORRELATION_COLUMNS = [
  'correlationId',
  'X-Correlation-Id',
  'traceId',
  'requestId',
  'X-Request-Id',
];

/** Réception de logs par le réseau (voir `store/streams.ts`). */
export interface IngestSettings {
  enabled: boolean;
  http: boolean;
  httpPort: number;
  udp: boolean;
  udpPort: number;
  /** Syslog en UDP et en TCP sur le même port (514 : droits d'administrateur hors Windows). */
  syslog: boolean;
  syslogPort: number;
  /** OpenTelemetry (OTLP/HTTP) : traces et logs des exportateurs, sur `/v1/traces` et `/v1/logs`. */
  otlp: boolean;
  otlpPort: number;
  /** Écoute sur toutes les interfaces (0.0.0.0) plutôt que sur 127.0.0.1. */
  remote: boolean;
  /** Mémoire maximale par flux, en Mo. */
  maxMb: number;
}

/**
 * 5341 : le port de Seq (le sink Seq de Serilog l'utilise par défaut) ; 7071 : log4net ;
 * 514 : syslog (désactivé par défaut : il demande des droits d'administrateur sous Linux et
 * macOS) ; 4318 : OTLP/HTTP, le port par défaut des exportateurs OpenTelemetry.
 */
export const DEFAULT_INGEST: IngestSettings = {
  enabled: false,
  http: true,
  httpPort: 5341,
  udp: true,
  udpPort: 7071,
  syslog: false,
  syslogPort: 514,
  otlp: true,
  otlpPort: 4318,
  remote: false,
  maxMb: 32,
};

export type Theme = 'system' | 'dark' | 'light';
export type Density = 'compact' | 'normal' | 'comfortable';

/** Polices des lignes de log ; les libellés sont traduits (clés `settings.fonts.*`). */
export const FONT_STACKS = {
  system: 'ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
  jetbrains: '"JetBrains Mono", ui-monospace, monospace',
  fira: '"Fira Code", ui-monospace, monospace',
  ui: 'Inter, "Segoe UI", system-ui, sans-serif',
};
export type FontId = keyof typeof FONT_STACKS;

/** Accent par défaut des versions ≤ 13, enregistré avec les réglages. */
const LEGACY_ACCENT = '#7c5cff';

/** Anciennes valeurs (libellés français, versions ≤ 2) → identifiants. */
const LEGACY_FONTS: Record<string, FontId> = {
  'Système (monospace)': 'system',
  'JetBrains Mono': 'jetbrains',
  'Fira Code': 'fira',
  'Interface (sans-serif)': 'ui',
};

export interface SettingsState {
  /** Langue de l'interface (par défaut celle du système). */
  language: Language;
  /** Mode : suivre le système, ou toujours le thème clair ou sombre choisi. */
  theme: Theme;
  /** Thème utilisé en mode clair, et en mode sombre (identifiants de lib/themes.ts). */
  lightTheme: string;
  darkTheme: string;
  /** Couleur d'accent ; vide : celle du thème. */
  accent: string;
  /**
   * Contraste élevé quand le système le demande (`prefers-contrast: more`, contraste élevé de
   * Windows, « Augmenter le contraste » de macOS) : le thème à contraste élevé de la famille
   * affichée remplace celui choisi.
   */
  followSystemContrast: boolean;
  /** Coloration syntaxique du panneau Détail (JSON, piles d'appels, mots-clés). */
  syntaxHighlight: boolean;
  density: Density;
  fontSize: number;
  fontFamily: FontId;
  zebra: boolean;
  showLineNumbers: boolean;
  /**
   * Signets automatiques : les erreurs de la vue, listées dans le panneau Signets et
   * parcourues par F2 / Maj+F2 comme les signets posés.
   */
  errorBookmarks: boolean;
  animateNewLines: boolean;
  /** Ordre des nouveaux onglets : les évènements les plus récents en haut de la grille. */
  newestFirst: boolean;
  /** Chronologie au-dessus de la grille. */
  showTimeline: boolean;
  /**
   * Colonnes de corrélation équivalentes, réunies dans la colonne « Corrélation »
   * (`@correlation`). Un nom reconnaît aussi les propriétés en `…:nom` ou `….nom`.
   */
  correlationColumns: string[];
  ingest: IngestSettings;
  /** Compagnon `loginu-dotnet` du profileur .NET (vide : celui du PATH). */
  profilerPath: string;
  /** Connexions aux bases où exécuter les requêtes SQL des logs. */
  sqlConnections: SqlConnection[];
  /** Dernière connexion utilisée pour exécuter une requête. */
  sqlConnectionId: string;
  /** Proposer aussi les connexions enregistrées dans Datanuki (lues, jamais modifiées). */
  datanukiConnections: boolean;
  /**
   * Fonctions IA affichées (explication d'un évènement, recherche en langage naturel,
   * analyse d'une sélection), désactivées par défaut : rien de ce qui touche à l'IA
   * n'apparaît tant qu'elles ne sont pas activées dans Réglages › IA.
   */
  aiEnabled: boolean;
  /** Fournisseur des aides IA. */
  aiProvider: AiService;
  /** Modèle choisi pour chaque fournisseur (garde le choix en passant de l'un à l'autre). */
  aiModels: Partial<Record<AiService, string>>;
  /** Adresse de l'API du serveur de modèles local (LM Studio, Ollama…). */
  aiLocalUrl: string;
  /** Adresse du point d'accès compatible OpenAI (sa clé est au trousseau). */
  aiCompatibleUrl: string;
  /**
   * Masquer les secrets (mots de passe, jetons, clés, chaînes de connexion, adresses
   * e-mail) avant tout envoi au modèle (`redact` de `@bestiaire/ai`). Activé par défaut.
   */
  aiRedact: boolean;
  /** Rouvrir les onglets de la dernière session au démarrage. */
  restoreSession: boolean;
  /**
   * Rechercher les mises à jour au lancement puis toutes les six heures (application de
   * bureau : `lib/updateActions.ts`) ; la recherche à la demande reste possible.
   */
  updateCheck: boolean;
  /** Intervalle de vérification des fichiers, en millisecondes. */
  pollInterval: number;
  /** Profils de format, dans l'ordre de détection. */
  profiles: ParserProfile[];
  rules: FormatRule[];
  columnWidths: Record<string, number>;
  /** Colonnes masquées explicitement ; les propriétés le sont par défaut. */
  hiddenColumns: string[];
  shownColumns: string[];
  /** Ordre choisi en glissant les en-têtes (vide : ordre naturel des colonnes). */
  columnOrder: string[];

  set: (patch: Partial<SettingsState>) => void;
  updateProfile: (id: string, patch: Partial<ParserProfile>) => void;
  addProfile: (profile: ParserProfile) => void;
  removeProfile: (id: string) => void;
  resetProfiles: () => void;
  updateRule: (id: string, patch: Partial<FormatRule>) => void;
  setRules: (rules: FormatRule[]) => void;
  setColumnWidth: (column: string, width: number) => void;
  resetColumnWidth: (column: string) => void;
  setColumnVisible: (column: string, visible: boolean) => void;
  setColumnOrder: (order: string[]) => void;
}

/**
 * Motifs des règles intégrées dans les versions précédentes : une règle restée telle
 * quelle reçoit le motif actuel (niveaux FAIL, CRIT, DBUG, TRCE de la console .NET).
 */
const PREVIOUS_RULE_VALUES: Record<string, string[]> = {
  errors: ['^(ERROR|ERR|FATAL|FTL|CRITICAL|SEVERE)$'],
  verbose: ['^(DEBUG|DBG|TRACE|VRB)$'],
};

/**
 * Migration des réglages enregistrés (`version` : celle de l'enregistrement).
 * - Profils intégrés ajoutés depuis : ceux qui manquent sont ajoutés en tête.
 * - Polices : désignées par un identifiant plutôt que par leur libellé.
 * - Règles intégrées : celles que l'utilisateur n'a pas modifiées suivent leur nouvelle
 *   version ; celles ajoutées depuis la version enregistrée sont proposées une fois, à la fin.
 */
export function migrateSettings(state: unknown, version: number): SettingsState {
  const s = state as Partial<SettingsState>;
  const known = new Set((s.profiles ?? []).map((p) => p.id));
  const font = s.fontFamily as string | undefined;
  // Noms intégrés en français (≤ v2) : vidés pour être traduits à l'affichage.
  const legacyProfile = (p: ParserProfile) =>
    (fr.profiles as Record<string, string>)[p.id] === p.name ? { ...p, name: '' } : p;
  const knownRules = new Set((s.rules ?? []).map((r) => r.id));
  const addedRules = Object.entries(RULES_ADDED_IN)
    .filter(([since]) => version < Number(since))
    .flatMap(([, ids]) => DEFAULT_RULES.filter((r) => ids.includes(r.id)))
    .filter((r) => !knownRules.has(r.id));
  const rules = s.rules && [
    ...s.rules.map((r) => {
      const named = (fr.rules as Record<string, string>)[r.id] === r.name ? { ...r, name: '' } : r;
      const latest = DEFAULT_RULES.find((d) => d.id === r.id);
      return latest && PREVIOUS_RULE_VALUES[r.id]?.includes(r.value)
        ? { ...named, value: latest.value }
        : named;
    }),
    ...addedRules,
  ];
  return {
    ...s,
    ...(rules && { rules }),
    // ≤ v13 : l'accent par défaut était enregistré ; il suit désormais le thème.
    ...(version < 14 && s.accent === LEGACY_ACCENT && { accent: '' }),
    // Réglages de réception ajoutés depuis (syslog…) : valeurs par défaut.
    ingest: { ...DEFAULT_INGEST, ...s.ingest },
    fontFamily: font && font in FONT_STACKS ? font : (LEGACY_FONTS[font ?? ''] ?? 'system'),
    profiles: [
      ...BUILTIN_PROFILES.filter((p) => !known.has(p.id)),
      ...(s.profiles ?? []).map((p): ParserProfile =>
        legacyProfile({
          ...{ format: 'regex', defaultLevel: '' },
          ...(p as Partial<ParserProfile>),
        } as ParserProfile),
      ),
    ],
  } as SettingsState;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      language: systemLanguage(),
      theme: 'system',
      lightTheme: DEFAULT_THEMES.light,
      darkTheme: DEFAULT_THEMES.dark,
      accent: '',
      followSystemContrast: true,
      syntaxHighlight: true,
      density: 'normal',
      fontSize: 13,
      fontFamily: 'system',
      zebra: true,
      showLineNumbers: true,
      errorBookmarks: false,
      animateNewLines: true,
      newestFirst: false,
      showTimeline: true,
      pollInterval: 500,
      restoreSession: true,
      updateCheck: true,
      ingest: DEFAULT_INGEST,
      profilerPath: '',
      sqlConnections: [],
      sqlConnectionId: '',
      datanukiConnections: true,
      aiEnabled: false,
      aiProvider: 'anthropic',
      aiModels: { ...DEFAULT_MODELS },
      aiLocalUrl: DEFAULT_LOCAL_URL,
      aiCompatibleUrl: '',
      aiRedact: true,
      correlationColumns: DEFAULT_CORRELATION_COLUMNS,
      profiles: BUILTIN_PROFILES,
      rules: DEFAULT_RULES,
      columnWidths: {},
      hiddenColumns: [],
      shownColumns: [],
      columnOrder: [],

      set: (patch) => set(patch),
      updateProfile: (id, patch) =>
        set((s) => ({ profiles: s.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
      addProfile: (profile) => set((s) => ({ profiles: [...s.profiles, profile] })),
      removeProfile: (id) => set((s) => ({ profiles: s.profiles.filter((p) => p.id !== id) })),
      resetProfiles: () => set({ profiles: BUILTIN_PROFILES }),
      updateRule: (id, patch) =>
        set((s) => ({ rules: s.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
      setRules: (rules) => set({ rules }),
      setColumnWidth: (column, width) =>
        set((s) => ({ columnWidths: { ...s.columnWidths, [column]: Math.round(width) } })),
      resetColumnWidth: (column) =>
        set((s) => {
          const { [column]: _removed, ...columnWidths } = s.columnWidths;
          return { columnWidths };
        }),
      setColumnOrder: (columnOrder) => set({ columnOrder }),
      setColumnVisible: (column, visible) =>
        set((s) => ({
          hiddenColumns: visible
            ? s.hiddenColumns.filter((c) => c !== column)
            : [...new Set([...s.hiddenColumns, column])],
          shownColumns: visible
            ? [...new Set([...s.shownColumns, column])]
            : s.shownColumns.filter((c) => c !== column),
        })),
    }),
    {
      name: 'loggy-settings',
      version: 14,
      migrate: migrateSettings,
    },
  ),
);

export const ROW_HEIGHT_FACTOR: Record<Density, number> = {
  compact: 1.6,
  normal: 1.95,
  comfortable: 2.4,
};

/**
 * Une colonne est-elle visible ? Les propriétés (log4j, W3C) sont masquées par défaut, sauf
 * celles des spans OpenTelemetry (durée, statut…).
 */
export function isColumnVisible(
  settings: Pick<SettingsState, 'hiddenColumns' | 'shownColumns'>,
  name: string,
  kind: string,
) {
  if (settings.hiddenColumns.includes(name)) return false;
  if (kind === 'property' && SPAN_COLUMNS.includes(name)) return true;
  if (kind === 'property' || name === '@parser') return settings.shownColumns.includes(name);
  return true;
}

/**
 * Colonnes affichées par la grille (et exportées en CSV), dans l'ordre affiché : visibles,
 * colonnes d'un span (durée, statut…) juste avant le message, puis l'ordre choisi en
 * glissant les en-têtes. `index` : rang de la colonne dans les cellules d'une ligne.
 */
export function displayedColumns<C extends { name: string; kind: string }>(
  columns: C[],
  settings: Pick<SettingsState, 'hiddenColumns' | 'shownColumns' | 'columnOrder'>,
): (C & { index: number })[] {
  const visible = columns
    .map((c, index) => ({ ...c, index }))
    .filter((c) => isColumnVisible(settings, c.name, c.kind));
  const span = visible.filter((c) => SPAN_COLUMNS.includes(c.name));
  const rest = visible.filter((c) => !SPAN_COLUMNS.includes(c.name));
  const at = rest.findIndex((c) => c.name === 'message');
  const natural =
    span.length && at >= 0 ? [...rest.slice(0, at), ...span, ...rest.slice(at)] : visible;
  const byName = new Map(natural.map((c) => [c.name, c]));
  return orderColumns(
    natural.map((c) => c.name),
    settings.columnOrder ?? [],
  ).map((name) => byName.get(name)!);
}
