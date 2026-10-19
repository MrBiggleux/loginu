import { CircleAlert, Info, X } from 'lucide-react';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import { useViews } from '../store/views';

export function Toasts() {
  const toasts = useViews((s) => s.toasts);
  const dismiss = useViews((s) => s.dismissToast);
  const t = useT();
  return (
    <div className="toasts">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`}>
          {toast.kind === 'error' ? <CircleAlert size={16} /> : <Info size={16} />}
          <span>{describeError(toast.error, t)}</span>
          <button
            className="icon-btn small"
            onClick={() => dismiss(toast.id)}
            aria-label={t('common.close')}
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
