import { Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useT } from '../i18n';
import { useModalSize } from '../hooks/useModalSize';

/** Fenêtres ouvertes, de la plus ancienne à celle du dessus (Échap ne ferme que celle-ci). */
const openModals: object[] = [];

/**
 * Fenêtre modale (fond assombri, Échap ou clic à l'extérieur pour fermer), comme dans
 * Gitsune, Makeneko et Datanuki. Avec `resizable`, une poignée en bas à droite la
 * redimensionne et un bouton (ou un double-clic sur le titre) l'agrandit ; sa taille est
 * mémorisée sous cette clé.
 */
export function Modal({
  title,
  icon,
  onClose,
  children,
  footer,
  width = 520,
  className = '',
  resizable,
}: {
  title: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  className?: string;
  resizable?: string;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const sizing = useModalSize(resizable, box);

  useEffect(() => {
    const token = {};
    openModals.push(token);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || openModals.at(-1) !== token) return;
      // Un menu ou une liste ouverte (popover) se ferme d'abord, seul.
      if (document.querySelector('.popover, .select-popover')) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      openModals.splice(openModals.indexOf(token), 1);
    };
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={`modal ${className}${sizing.maximized ? ' maximized' : ''}${sizing.size ? ' sized' : ''}`}
        role="dialog"
        aria-modal
        style={
          {
            width: sizing.maximized ? undefined : (sizing.size?.width ?? width),
            height: sizing.maximized ? undefined : sizing.size?.height,
            '--modal-h': sizing.height ? `${sizing.height}px` : undefined,
          } as React.CSSProperties
        }
      >
        <header
          className="modal-header"
          onDoubleClick={(e) =>
            resizable && !(e.target as Element).closest('button') && sizing.toggle()
          }
        >
          {icon && <span className="modal-icon">{icon}</span>}
          <h2>{title}</h2>
          {resizable && (
            <button
              type="button"
              className="icon-btn"
              onClick={sizing.toggle}
              aria-label={t(sizing.maximized ? 'common.restoreSize' : 'common.maximize')}
              title={t(sizing.maximized ? 'common.restoreSize' : 'common.maximize')}
            >
              {sizing.maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            <X size={16} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
        {resizable && !sizing.maximized && (
          <span
            className="modal-resize"
            aria-hidden
            onPointerDown={sizing.startResize}
            onDoubleClick={sizing.reset}
            title={t('common.resizeHint')}
          />
        )}
      </div>
    </div>
  );
}
