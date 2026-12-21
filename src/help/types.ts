// Aide intégrée : sujets, blocs de contenu, et textes par langue (`fr.ts`, `en.ts`).
//
// Le contenu est des données : chaque langue fournit tous les sujets (TypeScript le
// vérifie). Dans les textes, `code`, **gras** et [lien](#sujet) sont mis en forme, et les
// valeurs {http}, {otlp}, {udpPort}, {syslogPort}, {host}, {mod} sont remplacées par les
// réglages courants (voir `HelpDialog`).

/** Sujets, dans l'ordre du sommaire. */
export const HELP_TOPICS = [
  'start',
  'search',
  'correlate',
  'formats',
  'shortcuts',
  'server',
  'sql',
  'ai',
  'releases',
  'overview',
  'serilog',
  'mel',
  'opentelemetry',
  'profiler',
  'entity-framework',
  'nlog',
  'log4net',
  'java',
  'node-python',
  'syslog',
  'journald',
  'containers',
  'windows',
] as const;

export type HelpTopicId = (typeof HELP_TOPICS)[number];

/** Partie du sommaire : utiliser Loginu, ou y envoyer les logs de ses applications. */
export const TOPIC_GROUP: Record<HelpTopicId, 'use' | 'integrate'> = {
  start: 'use',
  search: 'use',
  correlate: 'use',
  formats: 'use',
  shortcuts: 'use',
  server: 'use',
  sql: 'use',
  ai: 'use',
  releases: 'use',
  overview: 'integrate',
  serilog: 'integrate',
  mel: 'integrate',
  opentelemetry: 'integrate',
  profiler: 'integrate',
  'entity-framework': 'integrate',
  nlog: 'integrate',
  log4net: 'integrate',
  java: 'integrate',
  'node-python': 'integrate',
  syslog: 'integrate',
  journald: 'integrate',
  containers: 'integrate',
  windows: 'integrate',
};

export type HelpBlock =
  | { type: 'p'; text: string }
  /** Intertitre. */
  | { type: 'h'; text: string }
  | { type: 'list'; items: string[] }
  /** Étapes numérotées. */
  | { type: 'steps'; items: string[] }
  /** Extrait à copier ; `title` : fichier ou contexte (« Program.cs », « appsettings.json »). */
  | { type: 'code'; code: string; title?: string }
  /** Encadré : conseil ou mise en garde. */
  | { type: 'tip'; text: string }
  | { type: 'table'; head: string[]; rows: string[][] }
  /** Tableau des raccourcis clavier, construit depuis `lib/shortcuts.ts`. */
  | { type: 'shortcuts' }
  /** Bouton qui ouvre l'assistant « Application .NET » (onglet donné). */
  | { type: 'action'; label: string; tab: 'launch' | 'env' | 'ef6' }
  /** Bouton qui lance la prise en main rapide (`TourDialog`). */
  | { type: 'tour'; label: string }
  /** Notes de version, lues dans CHANGELOG.md (voir `lib/releaseNotes.ts`). */
  | { type: 'releases' };

export interface HelpTopicContent {
  title: string;
  /** Une phrase, sous le titre et dans le sommaire filtré. */
  summary: string;
  /** Mots-clés supplémentaires pour la recherche. */
  keywords?: string;
  blocks: HelpBlock[];
}

export interface HelpContent {
  title: string;
  search: string;
  noResults: string;
  groups: Record<'use' | 'integrate', string>;
  copy: string;
  copied: string;
  /** Raccourcis du tableau `shortcuts`, en plus de ceux de `lib/shortcuts.ts`. */
  shortcuts: {
    head: [string, string];
    open: string;
    openInTab: string;
    openUrl: string;
    openUrlInTab: string;
    newTab: string;
    search: string;
    settings: string;
    saveWorkspace: string;
    saveWorkspaceAs: string;
    focus: string;
    aiSearch: string;
    help: string;
    extra: [string, string][];
  };
  topics: Record<HelpTopicId, HelpTopicContent>;
  /**
   * Notes de version (le texte des changements vient de CHANGELOG.md, en anglais, ou de sa
   * traduction `help/changelog/<langue>.md`).
   */
  releases: {
    installed: string;
    isNew: string;
    /** Note sous le titre (langue du changelog…), éventuellement vide. */
    note: string;
    empty: string;
    /** Version pas encore traduite (texte anglais d'origine) ; vide en anglais. */
    untranslated: string;
    /** Titres des sections du changelog, par emoji de section (`✨`, `🐛`…). */
    sections: Record<string, string>;
  };
  /** Prise en main rapide : un assistant de quelques étapes. */
  tour: TourContent;
}

/** Action proposée par une étape de la prise en main. */
export type TourAction = 'open' | 'openFolder' | 'newestFirst' | 'help' | 'releases' | 'dotnet';

export interface TourStep {
  /** Icône (voir `TourDialog`). */
  icon: 'welcome' | 'open' | 'live' | 'search' | 'sort' | 'panels' | 'sql' | 'integrate' | 'done';
  title: string;
  text: string;
  points?: string[];
  actions?: { action: TourAction; label: string }[];
}

export interface TourContent {
  title: string;
  step: string;
  previous: string;
  next: string;
  skip: string;
  finish: string;
  steps: TourStep[];
}
