import { useT } from '../../i18n';
import { panelShown, PANEL_IDS, zoneOf } from '../../lib/docking';
import { useAiEnabled } from '../../store/assist';
import { useLayout } from '../../store/layout';
import { PANELS } from './panels';

/** Barre verticale d'icônes : affiche ou masque chaque panneau, où qu'il soit ancré. */
export function ActivityBar() {
  const docking = useLayout((s) => s.docking);
  const toggle = useLayout((s) => s.toggle);
  const ai = useAiEnabled();
  const t = useT();

  return (
    <nav className="activity-bar" aria-label={t('dock.panels')}>
      {PANEL_IDS.filter((id) => ai || !PANELS[id].ai).map((id) => {
        const { titleKey, icon: Icon } = PANELS[id];
        return (
          <button
            key={id}
            className={`activity-btn${panelShown(docking, id) ? ' active' : ''}`}
            title={`${t(titleKey)} (${t(`dock.${zoneOf(docking, id)}`)})`}
            onClick={() => toggle(id)}
          >
            <Icon size={18} />
          </button>
        );
      })}
    </nav>
  );
}
