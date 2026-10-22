import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

export function Switch({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`switch${on ? ' on' : ''}`}
      onClick={() => onChange(!on)}
    />
  );
}

interface SegmentedProps<T extends string> {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Setting({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: ReactNode;
}) {
  return (
    <div className="setting">
      <div>
        <div>{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

/**
 * Entrée d'un menu (contextuel ou non) : icône, libellé tronqué par « … » s'il est trop long
 * (le texte complet en infobulle), raccourci éventuel.
 */
export function MenuItem({
  icon,
  label,
  shortcut,
  disabled,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  /** Choix en cours (coché). */
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`btn ghost small menu-item${active ? ' active' : ''}`}
      disabled={disabled}
      aria-pressed={active}
      onClick={onClick}
    >
      {icon}
      <span className="label" title={label}>
        {label}
      </span>
      {shortcut && <span className="shortcut">{shortcut}</span>}
      {active && <Check size={13} className="menu-check" />}
    </button>
  );
}
