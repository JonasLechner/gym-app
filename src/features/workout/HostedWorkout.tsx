import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { createAccountOutbox } from '../../accountOutbox';
import { pendingWorkspace } from '../../accountPending';
import { createAccountApi, uploadQueuedChanges, type SyncCommand } from '../../accountSync';
import { accountSessionMarker, writeAccountTabCache } from '../../accountTabCache';
import type { Workspace } from '../../accountWorkspace';
import { s } from '../../styles';
import { Button } from '../../ui';
import { AccountWorkoutScreen } from '../more/AccountWorkoutScreen';

const api = createAccountApi();
const outbox = createAccountOutbox();

// One verified account and one server snapshot across all tabs. The local-only StoreProvider
// is never mounted here. Reloading requires the gate to verify the server session again.
export function HostedWorkout({
  accountId,
  children,
}: {
  accountId: string;
  children: React.ReactNode;
}) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [status, setStatus] = useState('Loading account…');
  const [failed, setFailed] = useState(false);
  const base = useRef<Workspace | undefined>(undefined);
  const active = useRef(false);
  const chain = useRef(Promise.resolve());
  const marker = useRef(window.localStorage.getItem(accountSessionMarker));
  function current() {
    return active.current && marker.current === window.localStorage.getItem(accountSessionMarker);
  }
  async function displayPending(message: string) {
    const queue = await outbox.list(accountId);
    if (!current() || !base.current) return;
    setWorkspace(pendingWorkspace(base.current, queue));
    setStatus(
      queue.some((item) => item.conflictId)
        ? 'Conflict · Review in More → Account & sync'
        : queue.length
          ? `${queue.length} queued · ${message}`
          : message,
    );
  }
  async function synchronize() {
    if (!current()) return;
    setFailed(false);
    try {
      const account = await api.session();
      if (!current() || account.id !== accountId) {
        if (current()) window.location.reload();
        return;
      }
      let uploadFailed = false;
      try {
        await uploadQueuedChanges(accountId, outbox, api);
      } catch {
        uploadFailed = true;
      }
      if (!current()) return;
      const fresh = await api.workspace(accountId);
      if (!current()) return;
      base.current = fresh.workspace;
      try {
        writeAccountTabCache(window.sessionStorage, account, fresh.snapshot, marker.current);
      } catch {
        /* The in-memory snapshot still works. */
      }
      await displayPending(
        uploadFailed ? 'Upload failed · Check Account & sync' : 'Account synced',
      );
    } catch {
      if (!current()) return;
      setFailed(true);
      setStatus(
        base.current ? 'Sync paused · Check your connection' : 'Could not load your account.',
      );
    }
  }
  function refresh() {
    chain.current = chain.current.then(synchronize, synchronize);
  }
  useEffect(() => {
    active.current = true;
    refresh();
    function resume() {
      if (document.visibilityState === 'visible' && navigator.onLine) refresh();
    }
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', resume);
    return () => {
      active.current = false;
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [accountId]);
  async function save(command: SyncCommand) {
    if (!current()) throw new Error('The active session changed.');
    await outbox.add(accountId, command);
    await displayPending(navigator.onLine ? 'Syncing…' : 'Offline');
    if (navigator.onLine) refresh();
  }
  if (!workspace)
    return (
      <View style={[s.screen, s.center]}>
        <Text style={s.rowTitle}>{status}</Text>
        {failed && <Button label="Try again" onPress={refresh} />}
      </View>
    );
  return (
    <AccountWorkoutScreen
      inline
      workspace={workspace}
      syncStatus={status}
      refreshAccount={refresh}
      close={() => {}}
      save={save}
    >
      {children}
    </AccountWorkoutScreen>
  );
}
