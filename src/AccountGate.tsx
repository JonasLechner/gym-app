import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { AccountRequestError, createAccountApi, sessionEnded } from './accountSync';
import { accountSessionMarker, clearAccountTabCache } from './accountTabCache';
import { s } from './styles';
import { Button } from './ui';

// Only a server-verified session can mount the app. A cached snapshot is not a login.
export function AccountGate({ children }: { children: (id: string) => React.ReactNode }) {
  const [accountId, setAccountId] = useState<string | null>(null);
  const [phase, setPhase] = useState<'checking' | 'signedOut' | 'unavailable'>('checking');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let generation = 0;
    function lock() {
      generation++;
      setAccountId(null);
      setPhase('signedOut');
      try {
        clearAccountTabCache(window.sessionStorage);
      } catch {
        /* Storage may be disabled. */
      }
    }
    function invalidate(event: StorageEvent) {
      if (event.key === accountSessionMarker || event.key === null) lock();
    }
    async function check() {
      const current = ++generation;
      try {
        const account = await createAccountApi(globalThis.fetch, () => {}).session();
        if (current !== generation) return;
        if (!account.id) throw new Error('Empty account ID');
        setAccountId(account.id);
      } catch (reason) {
        if (current !== generation) return;
        if (reason instanceof AccountRequestError && [401, 403].includes(reason.status)) lock();
        else setPhase('unavailable');
      }
    }
    function resume() {
      if (document.visibilityState === 'visible' && navigator.onLine) void check();
    }
    window.addEventListener(sessionEnded, lock);
    window.addEventListener('storage', invalidate);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    void check();
    return () => {
      generation++;
      window.removeEventListener(sessionEnded, lock);
      window.removeEventListener('storage', invalidate);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [attempt]);
  if (accountId) return <React.Fragment key={accountId}>{children(accountId)}</React.Fragment>;
  return (
    <View style={[s.screen, s.center]}>
      <View style={{ width: '90%', maxWidth: 380, gap: 16 }}>
        <Text style={s.loading}>LIFTNOTES</Text>
        {phase === 'checking' ? (
          <Text style={s.rowSub}>Checking your session…</Text>
        ) : phase === 'signedOut' ? (
          <>
            <Text style={s.cardTitle}>Sign in to your workout log</Text>
            <Text style={s.rowSub}>
              Workouts saved on this device stay separate unless you import them.
            </Text>
            <Button
              label="Sign in with Google"
              onPress={() => window.location.assign('/api/auth/google/start')}
            />
          </>
        ) : (
          <>
            <Text style={s.rowTitle}>Couldn’t verify your session</Text>
            <Text style={s.rowSub}>Connect to the internet to open LiftNotes.</Text>
            <Button
              label="Try again"
              onPress={() => {
                setPhase('checking');
                setAttempt((value) => value + 1);
              }}
            />
          </>
        )}
      </View>
    </View>
  );
}
