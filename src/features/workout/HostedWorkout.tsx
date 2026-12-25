import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { createAccountOutbox } from '../../accountOutbox';
import { AccountRequestError, createAccountApi, uploadQueuedChanges } from '../../accountSync';
import {
  accountSessionMarker,
  readAccountTabCache,
  writeAccountTabCache,
} from '../../accountTabCache';
import type { Workspace } from '../../accountWorkspace';
import { s } from '../../styles';
import { Button } from '../../ui';
import { AccountWorkoutScreen } from '../more/AccountWorkoutScreen';

const api = createAccountApi();
const outbox = createAccountOutbox();

export function HostedWorkout({
  local,
  history = false,
  children,
}: {
  local: React.ReactNode;
  history?: boolean;
  children?: React.ReactNode;
}) {
  const [mode, setMode] = useState<'loading' | 'local' | 'account'>('loading');
  const [state, setState] = useState<{ id: string; workspace: Workspace; marker: string | null }>();
  const [status, setStatus] = useState('Checking account…');
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    let active = true;
    function invalidate(event: StorageEvent) {
      if (event.key === accountSessionMarker) {
        active = false;
        setState(undefined);
        setMode('local');
      }
    }
    window.addEventListener('storage', invalidate);
    async function load() {
      try {
        const marker = window.localStorage.getItem(accountSessionMarker);
        let account;
        try {
          account = await api.session();
        } catch (reason) {
          if (reason instanceof TypeError && navigator.onLine === false) {
            const cached = readAccountTabCache(window.sessionStorage, marker);
            if (cached && active && marker === window.localStorage.getItem(accountSessionMarker)) {
              setState({ id: cached.account.id, workspace: cached.workspace, marker });
              setMode('account');
              setStatus('Offline account copy');
              return;
            }
          }
          throw reason;
        }
        const { snapshot, workspace } = await api.workspace(account.id);
        if (!active || marker !== window.localStorage.getItem(accountSessionMarker)) return;
        try {
          writeAccountTabCache(window.sessionStorage, account, snapshot, marker);
        } catch {
          /* Online editing can still use the durable queue. */
        }
        setState({ id: account.id, workspace, marker });
        setMode('account');
        setStatus('Account workouts');
      } catch (reason) {
        if (!active) return;
        if (reason instanceof AccountRequestError && reason.status === 401) setMode('local');
        else setStatus('Could not load account workouts. You can still open local workouts.');
      }
    }
    void load();
    return () => {
      active = false;
      window.removeEventListener('storage', invalidate);
    };
  }, []);
  if (mode === 'local') return local;
  if (!state)
    return (
      <View style={s.card}>
        <Text style={s.rowTitle}>{status}</Text>
        <Button label="Open local workouts" kind="ghost" onPress={() => setMode('local')} />
      </View>
    );
  return (
    <View style={s.flex}>
      <View style={s.card}>
        <Text style={s.rowTitle}>{status}</Text>
        <Button
          label="Open local workouts"
          kind="ghost"
          onPress={() => {
            if (window.confirm('Switch to local workouts? Unqueued edits will be lost.'))
              setMode('local');
          }}
        />
      </View>
      <AccountWorkoutScreen
        key={`${state.id}:${generation}`}
        inline
        history={history}
        children={children}
        workspace={state.workspace}
        close={() => setGeneration((value) => value + 1)}
        save={async (command) => {
          if (state.marker !== window.localStorage.getItem(accountSessionMarker))
            throw new Error('The active session changed.');
          await outbox.add(state.id, command);
          setStatus('Change queued · Showing last synced workouts');
          if (navigator.onLine === false) return;
          try {
            const account = await api.session();
            if (
              account.id !== state.id ||
              state.marker !== window.localStorage.getItem(accountSessionMarker)
            )
              return;
            await uploadQueuedChanges(state.id, outbox, api);
            const queued = await outbox.list(state.id);
            const { snapshot, workspace } = await api.workspace(state.id);
            if (state.marker !== window.localStorage.getItem(accountSessionMarker)) return;
            try {
              writeAccountTabCache(window.sessionStorage, account, snapshot, state.marker);
            } catch {
              /* Sync has already completed. */
            }
            setState({ ...state, workspace });
            setStatus(
              queued.length
                ? 'Changes queued · See More for sync status'
                : command.kind === 'exercise'
                  ? 'Exercise synced'
                  : 'Workout synced',
            );
          } catch {
            setStatus('Check sync status in More');
          }
        }}
      />
    </View>
  );
}
