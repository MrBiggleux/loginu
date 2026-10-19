import { Check, ChevronDown } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { Popover } from './Popover';

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  /** Élément affiché avant le libellé (icône, drapeau…). */
  icon?: ReactNode;
}

interface Props<T extends string> {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  label?: string;
  width?: number;
}

/**
 * Liste déroulante sur mesure : contrairement à `<select>`, ses options peuvent contenir
 * des images (drapeaux SVG). Clavier : ↑ ↓ Début Fin pour choisir, Entrée pour valider,
 * Échap pour fermer.
 */
export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  label,
  width = 220,
}: Props<T>) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = options.find((o) => o.value === value) ?? options[0];

  const open = (target: HTMLElement) => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setAnchor(target);
  };
  const close = () => {
    setAnchor(null);
    button.current?.focus();
  };
  const choose = (option: DropdownOption<T>) => {
    onChange(option.value);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!anchor) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        open(e.currentTarget as HTMLElement);
      }
      return;
    }
    const moves: Record<string, number> = {
      ArrowDown: Math.min(options.length - 1, active + 1),
      ArrowUp: Math.max(0, active - 1),
      Home: 0,
      End: options.length - 1,
    };
    if (e.key in moves) {
      e.preventDefault();
      setActive(moves[e.key]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === 'Tab') {
      setAnchor(null);
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="dropdown-btn"
        style={{ width }}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={!!anchor}
        aria-controls={anchor ? listId : undefined}
        onClick={(e) => (anchor ? setAnchor(null) : open(e.currentTarget))}
        onKeyDown={onKeyDown}
      >
        {current?.icon}
        <span className="label">{current?.label}</span>
        <ChevronDown size={14} className="chevron" />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={close} width={width}>
          <div role="listbox" id={listId} aria-label={label} className="dropdown-list">
            {options.map((option, index) => (
              <div
                key={option.value}
                role="option"
                aria-selected={option.value === value}
                className={`dropdown-option${index === active ? ' active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(option)}
              >
                {option.icon}
                <span className="label">{option.label}</span>
                {option.value === value && <Check size={14} />}
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}
