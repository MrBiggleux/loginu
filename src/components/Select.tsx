import { Check, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { edgeEnabled, filterSuggestions, nextEnabled, typeAhead } from '../lib/listbox';

/*
 * Listes déroulantes de l'application. Les <select> et <datalist> natifs ouvrent une liste
 * dessinée par le système (WebView), hors du thème : on les remplace partout par ces
 * composants (règle ESLint dans eslint.config.js). La liste s'ouvre dans un « portail »
 * (directement dans <body>) pour passer au-dessus des fenêtres et ne pas être coupée par
 * un parent en `overflow: hidden`.
 */

/** Une option : `label` sert aussi à la recherche par frappe et à l'infobulle. */
export interface SelectOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Texte secondaire, discret, à droite du libellé. */
  hint?: string;
  disabled?: boolean;
}

/** Comme pour les menus : `'-'` sépare, une chaîne commençant par `#` titre un groupe. */
export type SelectItem<T extends string> = SelectOption<T> | '-' | `#${string}`;

export interface SelectProps<T extends string> {
  value: T;
  options: readonly SelectItem<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Classes ajoutées au bouton (qui a déjà `select`). */
  className?: string;
  style?: CSSProperties;
  /** Infobulle du bouton ; par défaut le libellé de l'option choisie. */
  title?: string;
  /** Affiché quand `value` ne correspond à aucune option. */
  placeholder?: string;
  id?: string;
  'aria-label'?: string;
}

/** Hauteur maximale de la liste ouverte (px) ; au-delà, elle défile. */
const MAX_HEIGHT = 320;
/** Délai (ms) au-delà duquel la recherche par frappe repart de zéro. */
const TYPE_AHEAD_MS = 700;

/**
 * Liste déroulante thémée, remplaçante de <select>. Clavier : ↑/↓, Entrée ou Espace
 * ouvrent ; ↑/↓, Début/Fin déplacent ; Entrée/Espace choisissent ; Échap ferme ; taper
 * des lettres va à l'option correspondante (et la choisit si la liste est fermée).
 *
 * Astuce React : le composant est générique (`Select<'a' | 'b'>`) ; TypeScript déduit `T`
 * des options et vérifie que `onChange` reçoit bien ce type, sans conversion `as`.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  disabled,
  className,
  style,
  title,
  placeholder,
  id,
  'aria-label': ariaLabel,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const listId = useId();

  // Astuce React : `useMemo` évite de recalculer ces tableaux à chaque rendu (survol…).
  const enabled = useMemo(
    () => options.map((o) => typeof o === 'object' && !o.disabled),
    [options],
  );
  const labels = useMemo(
    () => options.map((o) => (typeof o === 'object' ? o.label : '')),
    [options],
  );
  const selected = options.findIndex((o) => typeof o === 'object' && o.value === value);
  const current = selected >= 0 ? (options[selected] as SelectOption<T>) : undefined;

  const close = useCallback(() => setOpen(false), []);
  const show = () => {
    setActive(selected >= 0 && enabled[selected] ? selected : edgeEnabled(enabled, 'first'));
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (typeof option !== 'object' || option.disabled) return;
    setOpen(false);
    if (option.value !== value) onChange(option.value);
  };

  // L'option active reste visible quand on la déplace au clavier dans une longue liste.
  useEffect(() => {
    if (!open || active < 0) return;
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const { key } = e;
    const now = Date.now();
    const typing = now - typed.current.at < TYPE_AHEAD_MS && typed.current.text !== '';
    // Lettre (ou espace pendant une recherche) : recherche par frappe.
    if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && (key !== ' ' || typing)) {
      const text = (typing ? typed.current.text : '') + key;
      typed.current = { text, at: now };
      const found = typeAhead(labels, enabled, open ? active : selected, text);
      if (found >= 0) {
        if (open) setActive(found);
        else choose(found);
      }
      e.preventDefault();
      return;
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!open) show();
      else {
        const step = key === 'ArrowDown' ? 1 : -1;
        const from = active < 0 && step === -1 ? options.length : active;
        setActive(nextEnabled(enabled, from, step));
      }
    } else if ((key === 'Home' || key === 'End') && open) {
      setActive(edgeEnabled(enabled, key === 'Home' ? 'first' : 'last'));
    } else if (key === 'Enter' || key === ' ') {
      if (!open) show();
      else if (active >= 0) choose(active);
      else close();
    } else if (key === 'Escape' && open) {
      // La fenêtre (Modal) ignore Échap tant qu'une liste `.menu` est ouverte.
      close();
    } else {
      if (key === 'Tab') close();
      return;
    }
    e.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        className={`select select-trigger${open ? ' open' : ''}${className ? ` ${className}` : ''}`}
        style={style}
        title={title ?? current?.label}
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        data-own-escape={open || undefined}
        onClick={(e) => {
          // Dans un <label>, le clic serait renvoyé au bouton (deuxième bascule) : on l'annule.
          e.preventDefault();
          if (open) close();
          else show();
        }}
        onKeyDown={onKeyDown}
        // Espace active un bouton au relâchement : la touche est déjà traitée au keydown.
        onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
      >
        {current?.icon && <span className="select-icon">{current.icon}</span>}
        <span className={`select-value${current ? '' : ' placeholder'}`}>
          {current?.label ?? placeholder ?? value}
        </span>
        <ChevronDown size={14} className="select-chevron" aria-hidden />
      </button>
      <ListPopover
        anchor={button}
        listRef={list}
        open={open}
        id={listId}
        layoutKey={options.length}
        onClose={close}
      >
        {options.map((option, i) => {
          if (option === '-') return <div key={i} className="menu-sep" role="separator" />;
          if (typeof option === 'string') {
            return (
              <div key={i} className="menu-title" role="presentation">
                {option.slice(1)}
              </div>
            );
          }
          return (
            <OptionRow
              key={i}
              id={`${listId}-${i}`}
              index={i}
              label={option.label}
              icon={option.icon}
              hint={option.hint}
              disabled={option.disabled}
              active={i === active}
              selected={i === selected}
              onHover={setActive}
              onPick={choose}
            />
          );
        })}
      </ListPopover>
    </>
  );
}

export interface ComboboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'list' | 'style'
> {
  value: string;
  /** À chaque frappe, comme un champ ordinaire, et au choix d'une suggestion. */
  onChange: (value: string) => void;
  suggestions: readonly string[];
  /** Suggestion choisie (clic ou Entrée), après `onChange`. */
  onPick?: (value: string) => void;
  /** Nombre maximal de suggestions affichées. */
  limit?: number;
  /** Style du conteneur (largeur…) ; `className` s'applique au champ. */
  style?: CSSProperties;
}

/**
 * Champ libre avec suggestions thémées, remplaçant de <input list> + <datalist>. Le texte
 * reste libre ; la liste (filtrée par le texte tapé) s'ouvre à la frappe, au clic, avec ↓
 * ou le chevron. ↑/↓ parcourent, Entrée choisit la suggestion active, Échap ferme.
 */
export function Combobox({
  value,
  onChange,
  suggestions,
  onPick,
  limit = 100,
  style,
  className,
  onKeyDown,
  onBlur,
  onClick,
  disabled,
  ...rest
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Vrai après une frappe : la liste suit le texte. Faux à l'ouverture par clic ou ↓ :
  // toutes les suggestions, la valeur actuelle marquée.
  const [filtering, setFiltering] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();

  const items = useMemo(
    () => filterSuggestions(suggestions, filtering ? value : '', limit),
    [suggestions, filtering, value, limit],
  );
  const shown = open && items.length > 0;
  const enabled = useMemo(() => items.map(() => true), [items]);

  const close = useCallback(() => setOpen(false), []);
  const show = (fromTyping: boolean) => {
    setFiltering(fromTyping);
    setActive(fromTyping ? -1 : items.indexOf(value));
    setOpen(true);
  };
  const pick = (index: number) => {
    const item = items[index];
    if (item === undefined) return;
    setOpen(false);
    setFiltering(false);
    onChange(item);
    onPick?.(item);
  };

  useEffect(() => {
    if (!shown || active < 0) return;
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [shown, active]);

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const { key } = e;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return show(filtering);
      const step = key === 'ArrowDown' ? 1 : -1;
      setActive((i) => nextEnabled(enabled, i < 0 && step === -1 ? items.length : i, step));
      return;
    }
    if (shown && key === 'Enter' && active >= 0) {
      // La suggestion remplace le texte ; le formulaire éventuel n'est pas envoyé.
      e.preventDefault();
      return pick(active);
    }
    if (shown && key === 'Escape') {
      e.preventDefault();
      return close();
    }
    if (key === 'Enter' || key === 'Tab') close();
    onKeyDown?.(e);
  };

  return (
    <div
      ref={box}
      className={`combobox${shown ? ' open' : ''}`}
      style={style}
      data-own-escape={shown || undefined}
    >
      <input
        {...rest}
        ref={input}
        className={`input${className ? ` ${className}` : ''}`}
        value={value}
        disabled={disabled}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
          show(true);
        }}
        onClick={(e) => {
          if (!open) show(false);
          onClick?.(e);
        }}
        onKeyDown={keyDown}
        onBlur={(e) => {
          close();
          onBlur?.(e);
        }}
      />
      {suggestions.length > 0 && !disabled && (
        <button
          type="button"
          className="combobox-toggle"
          tabIndex={-1}
          aria-hidden
          // Le focus reste dans le champ (pas de `blur` qui validerait la saisie).
          onMouseDown={(e) => {
            e.preventDefault();
            input.current?.focus();
            if (open) close();
            else show(false);
          }}
        >
          <ChevronDown size={14} />
        </button>
      )}
      <ListPopover
        anchor={box}
        listRef={list}
        open={shown}
        id={listId}
        layoutKey={items.length}
        onClose={close}
      >
        {items.map((item, i) => (
          <OptionRow
            key={item}
            id={`${listId}-${i}`}
            index={i}
            label={item}
            active={i === active}
            selected={item === value}
            onHover={setActive}
            onPick={pick}
          />
        ))}
      </ListPopover>
    </div>
  );
}

/** Ligne d'option. La souris ne prend pas le focus : il reste sur le bouton ou le champ. */
function OptionRow({
  id,
  index,
  label,
  icon,
  hint,
  disabled,
  active,
  selected,
  onHover,
  onPick,
}: {
  id: string;
  index: number;
  label: string;
  icon?: ReactNode;
  hint?: string;
  disabled?: boolean;
  active: boolean;
  selected: boolean;
  onHover: (index: number) => void;
  onPick: (index: number) => void;
}) {
  return (
    <div
      id={id}
      role="option"
      data-index={index}
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      className={`select-option${active ? ' active' : ''}${selected ? ' selected' : ''}`}
      title={label}
      onMouseEnter={() => !disabled && onHover(index)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => !disabled && onPick(index)}
    >
      <Check size={14} className="select-option-check" aria-hidden />
      {icon && <span className="select-option-icon">{icon}</span>}
      <span className="select-option-label">{label}</span>
      {hint && <span className="select-option-hint">{hint}</span>}
    </div>
  );
}

interface Placement {
  left: number;
  top?: number;
  bottom?: number;
  minWidth: number;
  maxHeight: number;
  up: boolean;
}

/**
 * Liste ouverte sous (ou, faute de place, au-dessus de) `anchor`, au moins aussi large
 * que lui, gardée dans la fenêtre et replacée au défilement ou au redimensionnement. Un
 * clic ailleurs ou la perte du focus de la fenêtre la ferme.
 */
function ListPopover({
  anchor,
  listRef,
  open,
  id,
  layoutKey,
  onClose,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  id: string;
  /** Change quand le contenu change de taille (nombre d'options) : on replace la liste. */
  layoutKey: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const [place, setPlace] = useState<Placement | null>(null);

  useLayoutEffect(() => {
    // Placement mesuré avant l'affichage (effet « layout ») : pas de saut visible.
    if (!open) return;
    const update = () => {
      const a = anchor.current;
      const panel = listRef.current;
      if (!a || !panel) return;
      const r = a.getBoundingClientRect();
      // Largeur minimale posée avant de mesurer : la hauteur en dépend (retours à la ligne).
      panel.style.minWidth = `${r.width}px`;
      const height = panel.scrollHeight;
      const width = panel.offsetWidth;
      const below = window.innerHeight - r.bottom - 10;
      const above = r.top - 10;
      const up = below < Math.min(height, 180) && above > below;
      setPlace({
        left: Math.max(6, Math.min(r.left, window.innerWidth - width - 6)),
        top: up ? undefined : r.bottom + 4,
        bottom: up ? window.innerHeight - r.top + 4 : undefined,
        minWidth: r.width,
        maxHeight: Math.max(80, Math.min(MAX_HEIGHT, up ? above : below)),
        up,
      });
    };
    update();
    let frame = 0;
    const onScroll = (e: Event) => {
      if (listRef.current?.contains(e.target as Node)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, layoutKey, anchor, listRef]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchor.current?.contains(target) || listRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', onClose);
    };
  }, [open, anchor, listRef, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={listRef}
          id={id}
          role="listbox"
          className="menu select-popover"
          style={{
            left: place?.left ?? 0,
            top: place?.top,
            bottom: place?.bottom,
            minWidth: place?.minWidth,
            maxHeight: place?.maxHeight ?? MAX_HEIGHT,
            visibility: place ? 'visible' : 'hidden',
            transformOrigin: place?.up ? 'bottom left' : 'top left',
          }}
          initial={{ opacity: 0, scale: 0.97, y: place?.up ? 4 : -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.08 } }}
          transition={{ duration: 0.12, ease: [0.2, 0.8, 0.2, 1] }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
