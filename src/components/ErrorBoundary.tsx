import { TriangleAlert } from 'lucide-react';
import { Component, useState, type ReactNode } from 'react';
import { useT } from '../i18n';

interface Props {
  /** Ce qui n'a pas pu s'afficher : toute l'application, l'aide ou la vue d'un onglet. */
  what: 'app' | 'help' | 'view';
  /** Action du bouton principal (fermer l'aide…) ; à défaut, un nouvel essai. */
  onDismiss?: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Erreur pendant l'affichage d'un composant : sans ce garde-fou, React démonte toute
 * l'application et la fenêtre devient vide. Ici, seule la partie en faute est remplacée par
 * un message, avec le détail de l'erreur à copier pour la signaler.
 *
 * Astuce React : c'est le seul cas où une classe reste nécessaire. Aucun hook n'équivaut à
 * `getDerivedStateFromError` / `componentDidCatch`.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    console.error('Loginu :', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const retry = () => this.setState({ error: null });
    return (
      <ErrorCard
        what={this.props.what}
        error={error}
        onDismiss={() => {
          retry();
          this.props.onDismiss?.();
        }}
        dismissIsClose={!!this.props.onDismiss}
      />
    );
  }
}

function ErrorCard({
  what,
  error,
  onDismiss,
  dismissIsClose,
}: {
  what: Props['what'];
  error: Error;
  onDismiss: () => void;
  dismissIsClose: boolean;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const details = `${error.name}: ${error.message}\n${error.stack ?? ''}`.trim();
  return (
    <div className={`error-card error-${what}`} role="alert">
      <TriangleAlert size={22} />
      <div className="text">
        <strong>{t(`crash.${what}`)}</strong>
        <span>{t('crash.hint')}</span>
        <pre>{error.message}</pre>
        <div className="actions">
          {what === 'app' ? (
            <button className="btn primary small" onClick={() => window.location.reload()}>
              {t('crash.reload')}
            </button>
          ) : (
            <button className="btn primary small" onClick={onDismiss}>
              {dismissIsClose ? t('common.close') : t('crash.retry')}
            </button>
          )}
          <button
            className="btn ghost small"
            onClick={() => void navigator.clipboard?.writeText(details).then(() => setCopied(true))}
          >
            {copied ? t('crash.copied') : t('crash.copy')}
          </button>
        </div>
      </div>
    </div>
  );
}
