import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { backend } from '../lib/backend';
import {
  added,
  appendNotification,
  type AppNotification,
  type NewNotification,
} from '../lib/notifications';
import { uid } from '../lib/text';
import type { LaunchSession, ProfilerSession } from '../lib/types';

interface NotificationsState {
  /** Historique, du plus récent au plus ancien (gardé d'une session à l'autre). */
  items: AppNotification[];
  add: (entry: NewNotification) => void;
  markAllRead: () => void;
  remove: (id: string) => void;
  clear: () => void;
}

/**
 * Centre de notifications (cloche de la barre de titre) : les erreurs affichées un instant
 * et les évènements de l'application, à relire à son rythme.
 */
export const useNotifications = create<NotificationsState>()(
  persist(
    (set) => ({
      items: [],
      add: (entry) =>
        set((s) => ({ items: appendNotification(s.items, entry, uid(), Date.now()) })),
      markAllRead: () =>
        set((s) =>
          s.items.some((n) => !n.read) ? { items: s.items.map((n) => ({ ...n, read: true })) } : s,
        ),
      remove: (id) => set((s) => ({ items: s.items.filter((n) => n.id !== id) })),
      clear: () => set({ items: [] }),
    }),
    { name: 'loggy-notifications', version: 1 },
  ),
);

export const notify = (entry: NewNotification) => useNotifications.getState().add(entry);

const WATCH_INTERVAL = 3000;
let watching = false;

/**
 * Applications .NET lancées et profileurs (application de bureau) : leur démarrage et leur
 * arrêt sont notés, même quand l'assistant qui les a lancés est fermé.
 */
export function watchCompanions() {
  if (watching || backend.kind === 'server') return;
  watching = true;
  let launches: LaunchSession[] = [];
  let profilers: ProfilerSession[] = [];
  const poll = async () => {
    const [nextLaunches, nextProfilers] = await Promise.all([
      backend.dotnetLaunches().catch(() => launches),
      backend.profilerSessions().catch(() => profilers),
    ]);
    for (const l of added(launches, nextLaunches, (x) => String(x.id))) {
      if (l.running)
        notify({
          kind: 'info',
          source: 'dotnet',
          text: { key: 'notifications.launchStarted', params: { name: l.name } },
        });
    }
    for (const l of nextLaunches) {
      const before = launches.find((x) => x.id === l.id);
      if ((before?.running ?? true) && !l.running) stopped('launch', l.name, l.message);
    }
    for (const p of added(profilers, nextProfilers, (x) => String(x.pid))) {
      if (p.running)
        notify({
          kind: 'info',
          source: 'dotnet',
          text: { key: 'notifications.profilerStarted', params: { name: p.name, pid: p.pid } },
        });
    }
    for (const p of nextProfilers) {
      const before = profilers.find((x) => x.pid === p.pid);
      if ((before?.running ?? true) && !p.running) stopped('profiler', p.name, p.message);
    }
    launches = nextLaunches;
    profilers = nextProfilers;
  };
  void poll();
  setInterval(() => void poll(), WATCH_INTERVAL);
}

/** Arrêt d'une application ou d'un profileur, avec la dernière ligne du compagnon. */
function stopped(what: 'launch' | 'profiler', name: string, message: string) {
  const last = message.trim().split('\n').pop()?.trim() ?? '';
  notify({
    kind: /error|erreur|exception|introuvable|impossible|failed/i.test(message)
      ? 'warning'
      : 'info',
    source: 'dotnet',
    text: last
      ? { key: `notifications.${what}StoppedWith`, params: { name, message: last } }
      : { key: `notifications.${what}Stopped`, params: { name } },
  });
}
