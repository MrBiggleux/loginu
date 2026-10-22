import { afterEach, describe, expect, it, vi } from 'vitest';
import { useViews } from './views';

describe('notifications', () => {
  afterEach(() => {
    vi.useRealTimers();
    useViews.setState({ toasts: [] });
  });

  it('garde les erreurs jusqu’à leur fermeture, efface les informations', () => {
    vi.useFakeTimers();
    const { toast } = useViews.getState();
    toast({ code: 'ingestFailed', subject: 'Syslog UDP 127.0.0.1:514' });
    toast('Copié', 'info');
    vi.advanceTimersByTime(60_000);
    expect(useViews.getState().toasts.map((t) => t.kind)).toEqual(['error']);
  });

  it('ne répète pas le même message et borne la pile', () => {
    const { toast } = useViews.getState();
    toast({ code: 'ingestFailed', subject: 'a' });
    toast({ code: 'ingestFailed', subject: 'a' });
    expect(useViews.getState().toasts).toHaveLength(1);
    for (let i = 0; i < 10; i++) toast(new Error(`e${i}`));
    const toasts = useViews.getState().toasts;
    expect(toasts).toHaveLength(5);
    expect(String((toasts[4].error as Error).message)).toBe('e9');
  });
});
