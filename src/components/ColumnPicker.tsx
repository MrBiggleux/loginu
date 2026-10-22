import { Check, Search, Settings2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { columnLabel } from '../lib/labels';
import { isColumnVisible, useSettings } from '../store/settings';
import { useSettingsDrawer } from '../store/settingsDrawer';
import type { ViewTab } from '../store/views';
import { Popover } from './Popover';

/**
 * Choix rapide des colonnes affichées (clic droit sur un en-tête → « Choisir les colonnes ») :
 * recherche, cases à cocher qui s'appliquent tout de suite, et accès aux réglages complets.
 */
export function ColumnPicker({
  tab,
  anchor,
  onClose,
}: {
  tab: ViewTab;
  anchor: { x: number; y: number } | HTMLElement;
  onClose: () => void;
}) {
  const t = useT();
  const settings = useSettings();
  const [query, setQuery] = useState('');

  const columns = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return tab.columns.filter(
      (c) =>
        !wanted ||
        c.name.toLowerCase().includes(wanted) ||
        columnLabel(c.name, t).toLowerCase().includes(wanted),
    );
  }, [tab.columns, query, t]);
  const shown = tab.columns.filter((c) => isColumnVisible(settings, c.name, c.kind)).length;
  const hiddenMatches = columns.filter((c) => !isColumnVisible(settings, c.name, c.kind));

  return (
    <Popover anchor={anchor} onClose={onClose} width={300}>
      <h4>{t('columns.pickTitle', { shown, total: tab.columns.length })}</h4>
      <label className="column-picker-search">
        <Search size={13} />
        <input
          autoFocus
          className="input small"
          placeholder={t('columns.pickSearch')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Entrée : affiche la seule colonne masquée trouvée.
            if (e.key === 'Enter' && hiddenMatches.length === 1) {
              settings.setColumnVisible(hiddenMatches[0].name, true);
            }
          }}
        />
      </label>
      <div className="menu column-picker" role="listbox" aria-multiselectable>
        {columns.map((c) => {
          const visible = isColumnVisible(settings, c.name, c.kind);
          return (
            <button
              key={c.name}
              role="option"
              aria-selected={visible}
              className={`btn ghost small menu-item column-pick${visible ? ' on' : ''}`}
              title={c.name}
              onClick={() => settings.setColumnVisible(c.name, !visible)}
            >
              <span className="check">{visible && <Check size={12} />}</span>
              <span className="label">{columnLabel(c.name, t)}</span>
              <span className="kind">{t(`settings.columns.kinds.${c.kind}`)}</span>
            </button>
          );
        })}
        {columns.length === 0 && <p className="hint">{t('columns.pickNone')}</p>}
      </div>
      <div className="column-picker-actions">
        {hiddenMatches.length > 0 && (
          <button
            className="btn ghost small"
            onClick={() => hiddenMatches.forEach((c) => settings.setColumnVisible(c.name, true))}
          >
            {query.trim() ? t('columns.pickShowMatches') : t('columns.pickShowAll')}
          </button>
        )}
        <div className="spacer" />
        <button
          className="btn ghost small"
          onClick={() => {
            onClose();
            useSettingsDrawer.getState().show('columns');
          }}
        >
          <Settings2 size={13} /> {t('columns.pickSettings')}
        </button>
      </div>
    </Popover>
  );
}
