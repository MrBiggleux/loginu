import { PanelsTopLeft, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../i18n';
import { panelShown, PANEL_IDS, zoneOf, zoneVisible } from '../../lib/docking';
import { useAiEnabled } from '../../store/assist';
import { useLayout } from '../../store/layout';
import { Popover } from '../Popover';
import { MenuItem } from '../ui';
import { PANELS } from './panels';

/**
 * Bouton « Panneaux » de la barre de titre (comme Makeneko et Datanuki) : un panneau par
 * ligne, coché s'il est ouvert, pour l'afficher ou le fermer où qu'il soit ancré.
 */
export function PanelsMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const docking = useLayout((s) => s.docking);
  const ai = useAiEnabled();
  const t = useT();

  const toggle = (id: (typeof PANEL_IDS)[number]) => {
    const { show, hide, focus, setFocus } = useLayout.getState();
    if (panelShown(docking, id)) return hide(id);
    // En mode focus, les panneaux sont masqués : en afficher un fait sortir de ce mode.
    if (focus) setFocus(false);
    show(id);
  };

  return (
    <>
      <button
        className={`icon-btn${anchor ? ' active' : ''}`}
        title={t('dock.menu')}
        aria-label={t('dock.menu')}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <PanelsTopLeft size={16} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={270}>
          <h4>{t('dock.panels')}</h4>
          {/* Le menu reste ouvert : on peut afficher ou fermer plusieurs panneaux de suite. */}
          <div className="menu">
            {PANEL_IDS.filter((id) => ai || !PANELS[id].ai).map((id) => {
              const { titleKey, icon: Icon } = PANELS[id];
              const zone = zoneOf(docking, id);
              const open = !docking.hidden.includes(id) && zoneVisible(docking, zone);
              return (
                <MenuItem
                  key={id}
                  icon={<Icon size={13} />}
                  label={t(titleKey)}
                  shortcut={t(`dock.${zone}`)}
                  active={open}
                  onClick={() => toggle(id)}
                />
              );
            })}
            <div className="menu-separator" />
            <MenuItem
              icon={<RotateCcw size={13} />}
              label={t('dock.reset')}
              onClick={() => {
                setAnchor(null);
                useLayout.getState().resetLayout();
              }}
            />
          </div>
        </Popover>
      )}
    </>
  );
}
