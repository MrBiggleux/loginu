import {
  Bookmark,
  ChartNoAxesColumn,
  Flame,
  GanttChart,
  Layers,
  PanelBottom,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { MessageKey } from '../../i18n';
import type { PanelId, Zone } from '../../lib/docking';
import type { ViewTab } from '../../store/views';
import { AnalysisPanel } from '../panels/AnalysisPanel';
import { BookmarksPanel } from '../panels/BookmarksPanel';
import { DetailPanel } from '../panels/DetailPanel';
import { ProfilePanel } from '../panels/ProfilePanel';
import { SourcesPanel } from '../panels/SourcesPanel';
import { StatsPanel } from '../panels/StatsPanel';
import { TracePanel } from '../panels/TracePanel';

export interface PanelDefinition {
  titleKey: MessageKey;
  icon: LucideIcon;
  /** `side` : zone d'ancrage, pour adapter la disposition (en largeur ou en hauteur). */
  component: ComponentType<{ tab: ViewTab; side: Zone }>;
  /** Aide IA : absent de la barre d'activité quand les fonctions IA sont désactivées. */
  ai?: boolean;
}

/**
 * Registre des panneaux : pour en ajouter un, l'ajouter ici et dans `PANEL_IDS` (et sa
 * place d'origine dans `DEFAULT_DOCKING`, lib/docking.ts).
 */
export const PANELS: Record<PanelId, PanelDefinition> = {
  sources: { titleKey: 'panels.sources', icon: Layers, component: SourcesPanel },
  detail: { titleKey: 'panels.detail', icon: PanelBottom, component: DetailPanel },
  stats: { titleKey: 'panels.stats', icon: ChartNoAxesColumn, component: StatsPanel },
  trace: { titleKey: 'panels.trace', icon: GanttChart, component: TracePanel },
  profile: { titleKey: 'panels.profile', icon: Flame, component: ProfilePanel },
  bookmarks: { titleKey: 'panels.bookmarks', icon: Bookmark, component: BookmarksPanel },
  analysis: { titleKey: 'panels.analysis', icon: Sparkles, component: AnalysisPanel, ai: true },
};
