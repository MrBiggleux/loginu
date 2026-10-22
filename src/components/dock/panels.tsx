import {
  Bookmark,
  ChartNoAxesColumn,
  Flame,
  GanttChart,
  Layers,
  PanelBottom,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { MessageKey } from '../../i18n';
import type { DockSide, PanelId } from '../../store/layout';
import type { ViewTab } from '../../store/views';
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
  component: ComponentType<{ tab: ViewTab; side: DockSide }>;
}

/** Registre des panneaux : pour en ajouter un, l'ajouter ici et dans `PanelId`. */
export const PANELS: Record<PanelId, PanelDefinition> = {
  sources: { titleKey: 'panels.sources', icon: Layers, component: SourcesPanel },
  detail: { titleKey: 'panels.detail', icon: PanelBottom, component: DetailPanel },
  stats: { titleKey: 'panels.stats', icon: ChartNoAxesColumn, component: StatsPanel },
  trace: { titleKey: 'panels.trace', icon: GanttChart, component: TracePanel },
  profile: { titleKey: 'panels.profile', icon: Flame, component: ProfilePanel },
  bookmarks: { titleKey: 'panels.bookmarks', icon: Bookmark, component: BookmarksPanel },
};
