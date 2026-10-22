import {
  Bell,
  BellOff,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Copy,
  Info,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '../i18n';
import { notificationText, relativeTime, type NotificationKind } from '../lib/notifications';
import { useNotifications } from '../store/notifications';
import { Popover } from './Popover';
import { Segmented } from './ui';

const ICONS: Record<NotificationKind, LucideIcon> = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  success: CircleCheck,
};

/**
 * Cloche de la barre de titre : pastille du nombre de notifications non lues (rouge s'il y a
 * des erreurs), et l'historique à relire à son rythme. Les notifications sont marquées
 * comme lues à la fermeture du panneau : les nouvelles restent repérables pendant la lecture.
 */
export function NotificationCenter() {
  const items = useNotifications((s) => s.items);
  const t = useT();
  // Astuce React : une ref « fonction » vers un état rend l'élément utilisable au rendu
  // (une `useRef` ne doit pas être lue pendant le rendu).
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const unread = items.filter((n) => !n.read);
  const unreadErrors = unread.some((n) => n.kind === 'error');
  // Nouvelle notification : la cloche s'anime un instant.
  const [ring, setRing] = useState(0);
  const latest = items[0] ? `${items[0].id}:${items[0].count}` : '';
  const seen = useRef(latest);
  useEffect(() => {
    if (latest && latest !== seen.current) setRing((r) => r + 1);
    seen.current = latest;
  }, [latest]);

  const close = () => {
    setOpen(false);
    useNotifications.getState().markAllRead();
  };

  return (
    <>
      <button
        ref={setButton}
        className={`icon-btn notification-bell${open ? ' active' : ''}`}
        title={
          unread.length
            ? t('notifications.openUnread', { count: unread.length })
            : t('notifications.title')
        }
        aria-label={t('notifications.title')}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Bell size={16} key={ring} className={ring ? 'ring' : undefined} />
        {unread.length > 0 && (
          <span className={`notification-badge${unreadErrors ? ' error' : ''}`}>
            {unread.length > 99 ? '99+' : unread.length}
          </span>
        )}
      </button>
      {open && <NotificationPanel anchor={button} onClose={close} />}
    </>
  );
}

function NotificationPanel({
  anchor,
  onClose,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const items = useNotifications((s) => s.items);
  const { remove, clear, markAllRead } = useNotifications.getState();
  const [filter, setFilter] = useState<'all' | 'errors'>('all');
  const t = useT();
  const locale = useLocale();
  // Heure relative recalculée chaque minute tant que le panneau est ouvert.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const shown =
    filter === 'errors' ? items.filter((n) => n.kind === 'error' || n.kind === 'warning') : items;

  return (
    <Popover anchor={anchor} onClose={onClose} width={420}>
      <div className="notifications">
        <header>
          <h4>{t('notifications.title')}</h4>
          <Segmented
            value={filter}
            options={[
              { value: 'all', label: t('notifications.all') },
              { value: 'errors', label: t('notifications.errors') },
            ]}
            onChange={setFilter}
          />
          <div className="spacer" />
          <button
            className="icon-btn small"
            title={t('notifications.markRead')}
            disabled={!items.some((n) => !n.read)}
            onClick={markAllRead}
          >
            <CheckCheck size={14} />
          </button>
          <button
            className="icon-btn small"
            title={t('notifications.clear')}
            disabled={items.length === 0}
            onClick={clear}
          >
            <Trash2 size={14} />
          </button>
        </header>
        {shown.length === 0 ? (
          <p className="notifications-empty">
            <BellOff size={18} />
            {filter === 'errors' ? t('notifications.emptyErrors') : t('notifications.empty')}
          </p>
        ) : (
          <ul>
            {shown.map((n, i) => {
              const Icon = ICONS[n.kind];
              const text = notificationText(n, t);
              return (
                <li
                  key={n.id}
                  className={`notification ${n.kind}${n.read ? '' : ' unread'}`}
                  style={{ animationDelay: `${Math.min(i, 8) * 25}ms` }}
                >
                  <Icon size={15} className="kind" />
                  <div className="body">
                    <p className="text">{text}</p>
                    <p className="meta">
                      <span>{t(`notifications.sources.${n.source}`)}</span>
                      <span>·</span>
                      <time
                        dateTime={new Date(n.at).toISOString()}
                        title={new Date(n.at).toLocaleString(locale)}
                      >
                        {relativeTime(n.at, now, locale, t('notifications.justNow'))}
                      </time>
                      {n.count > 1 && (
                        <span className="count">
                          {t('notifications.repeated', { count: n.count })}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="actions">
                    <button
                      className="icon-btn small"
                      title={t('notifications.copy')}
                      onClick={() => void navigator.clipboard.writeText(text)}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      className="icon-btn small"
                      title={t('notifications.remove')}
                      onClick={() => remove(n.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Popover>
  );
}
