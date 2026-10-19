import { useT } from '../../i18n';
import { isPanelVisible, PANEL_IDS, sideOf, useLayout } from '../../store/layout';
import { PANELS } from './panels';

/** Barre verticale d'icônes : affiche ou masque chaque panneau, où qu'il soit ancré. */
export function ActivityBar() {
  const areas = useLayout((s) => s.areas);
  const toggle = useLayout((s) => s.toggle);
  const t = useT();

  return (
    <nav className="activity-bar" aria-label={t('dock.panels')}>
      {PANEL_IDS.map((id) => {
        const { titleKey, icon: Icon } = PANELS[id];
        const side = sideOf(areas, id);
        return (
          <button
            key={id}
            className={`activity-btn${isPanelVisible(areas, id) ? ' active' : ''}`}
            title={`${t(titleKey)}${side ? ` (${t(`dock.${side}`)})` : ''}`}
            onClick={() => toggle(id)}
          >
            <Icon size={18} />
          </button>
        );
      })}
    </nav>
  );
}
