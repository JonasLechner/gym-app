import { useCallback, useEffect, useState } from 'react';

export type RestTimerSession = { workoutId: string; startedAt: number };
export type RestTimerController = {
  session: RestTimerSession | null;
  reset: (workoutId: string) => void;
  stop: () => void;
};

/** Session-only UI state belongs above the tabs, not in workout data or JSON backups. */
export function useRestTimer(enabled: boolean): RestTimerController {
  const [session, setSession] = useState<RestTimerSession | null>(null);
  const stop = useCallback(() => setSession(null), []);
  useEffect(() => {
    if (!enabled) stop();
  }, [enabled, stop]);
  const reset = useCallback(
    (workoutId: string) => {
      if (enabled) setSession({ workoutId, startedAt: Date.now() });
    },
    [enabled],
  );
  return { session: enabled ? session : null, reset, stop };
}
