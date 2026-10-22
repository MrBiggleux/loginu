import { Check } from 'lucide-react';
import { useT } from '../i18n';
import { BOOKMARK_COLORS, type BookmarkColor } from '../lib/bookmarks';

/**
 * Pastilles de couleur d'un signet (couleurs des groupes d'onglets), la couleur actuelle
 * cochée. Utilisées par le panneau Signets et le menu contextuel d'une ligne.
 */
export function BookmarkColors({
  value,
  onChange,
}: {
  value: BookmarkColor;
  onChange: (color: BookmarkColor) => void;
}) {
  const t = useT();
  return (
    <div className="bookmark-colors" role="radiogroup" aria-label={t('bookmarks.color')}>
      {BOOKMARK_COLORS.map((color) => (
        <button
          key={color}
          role="radio"
          aria-checked={color === value}
          className={`swatch${color === value ? ' active' : ''}`}
          style={{ background: `var(--tg-${color})` }}
          title={t(`tabGroups.colors.${color}`)}
          aria-label={t(`tabGroups.colors.${color}`)}
          onClick={() => onChange(color)}
        >
          {color === value && <Check size={12} />}
        </button>
      ))}
    </div>
  );
}
