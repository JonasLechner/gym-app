import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  accountSessionMarker,
  clearAccountTabCache,
  readAccountTabCache,
  writeAccountTabCache,
} from '../../accountTabCache';
import { createAccountOutbox } from '../../accountOutbox';
import {
  AccountRequestError,
  createAccountApi,
  uploadQueuedChanges,
  type Account,
  type Conflict,
  type Version,
} from '../../accountSync';
import { AccountImportPanel } from './AccountImportPanel';
import type { SyncCommand } from '../../accountSync';
import { WorkspaceEditor } from './WorkspaceEditor';
import type { Workspace } from '../../accountWorkspace';
import type { QueuedCommand } from '../../accountSync';
import { s } from '../../styles';
import { C } from '../../theme';
import { Button, Header } from '../../ui';

const api = createAccountApi();
const outbox = createAccountOutbox();
type Labels = Workspace['labels'];
type Overview = {
  account: Account;
  queued: QueuedCommand[];
  conflicts: Conflict[];
  workspace: Workspace;
};

function VersionDetails({ version, labels }: { version: Version | null; labels: Labels }) {
  if (!version) return <Text style={styles.detail}>Server version unavailable.</Text>;
  if ('exercise' in version) {
    const { name, category_id, archived } = version.exercise;
    return (
      <>
        <Text style={s.rowTitle}>{name}</Text>
        <Text style={styles.detail}>
          {labels.categories[category_id] ?? 'Unknown category'} ·{' '}
          {archived ? 'Archived' : 'Active'}
        </Text>
      </>
    );
  }
  if (version.operation === 'delete') return <Text style={s.rowTitle}>Workout deleted</Text>;
  const { training_date, status, note, exercises } = version.workout;
  return (
    <>
      <Text style={s.rowTitle}>
        {training_date.split('-').reverse().join('.')} · {status}
      </Text>
      {note ? <Text style={styles.detail}>{note}</Text> : null}
      {exercises.map((entry) => (
        <View key={entry.id} style={styles.entry}>
          <Text style={styles.detail}>
            {labels.exercises[entry.exercise_id] ?? 'Unknown exercise'}
          </Text>
          {entry.sets.map((set) => (
            <Text style={styles.set} key={set.id}>
              {set.weight_kg} kg × {set.reps}
              {set.comment ? ` · ${set.comment}` : ''}
            </Text>
          ))}
        </View>
      ))}
    </>
  );
}

export function AccountSyncScreen({ onBack }: { onBack: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cached, setCached] = useState(false);
  const running = useRef(false);
  const attempts = useRef(new Map<string, string>());
  async function run(action?: (account: Account) => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    let sameAccount = !!overview;
    let verified = false;
    try {
      const marker = window.localStorage.getItem(accountSessionMarker);
      const account = await api.session();
      verified = true;
      sameAccount = overview?.account.id === account.id;
      // Do not keep another account's snapshot after verifying this session.
      if (!sameAccount) forgetTabCopy();
      if (!sameAccount) {
        setOverview(null);
        attempts.current.clear();
      }
      if (action && sameAccount) await action(account);
      const [conflicts, queued, { snapshot, workspace }] = await Promise.all([
        api.conflicts(account.id),
        outbox.list(account.id),
        api.workspace(account.id),
      ]);
      if (marker !== window.localStorage.getItem(accountSessionMarker)) return;
      setOverview({ account, conflicts, queued, workspace });
      setCached(false);
      try {
        writeAccountTabCache(window.sessionStorage, account, snapshot, marker);
      } catch {
        setError(
          'Could not save an offline copy for this tab. The queue is still stored separately.',
        );
      }
    } catch (reason) {
      if (reason instanceof AccountRequestError && [401, 403].includes(reason.status)) {
        setOverview(null);
        forgetTabCopy();
      } else if (!verified && reason instanceof TypeError && navigator.onLine === false) {
        try {
          const saved = await readOfflineOverview();
          if (saved) {
            setOverview(saved);
            setCached(true);
            return;
          }
        } catch {
          setError('Could not read the offline account copy. Reconnect and refresh.');
          return;
        }
      } else if (!sameAccount) {
        setOverview(null);
      }
      setError(reason instanceof Error ? reason.message : 'Sync could not be completed.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function forgetTabCopy() {
    try {
      clearAccountTabCache(window.sessionStorage);
    } catch {
      // Storage can be disabled. Never keep the account visible after an auth rejection.
    }
  }
  async function readOfflineOverview(): Promise<Overview | null> {
    const marker = window.localStorage.getItem(accountSessionMarker);
    const saved = readAccountTabCache(window.sessionStorage, marker);
    if (!saved) return null;
    const queued = await outbox.list(saved.account.id);
    if (marker !== window.localStorage.getItem(accountSessionMarker)) return null;
    return { ...saved, conflicts: [], queued };
  }
  useEffect(() => {
    function invalidate(event: StorageEvent) {
      if (
        event.storageArea !== window.localStorage ||
        (event.key !== accountSessionMarker && event.key !== null)
      )
        return;
      forgetTabCopy();
      setOverview(null);
      setCached(false);
      attempts.current.clear();
    }
    window.addEventListener('storage', invalidate);
    void run();
    return () => window.removeEventListener('storage', invalidate);
  }, []);
  async function signOut() {
    if (!overview || running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const queued = await outbox.list(overview.account.id);
      setOverview({ ...overview, queued });
      if (queued.length)
        throw new Error('Upload queued changes and resolve any conflicts before signing out.');
      clearAccountTabCache(window.sessionStorage);
      await api.signOut(overview.account.id);
      setOverview(null);
      setCached(false);
      attempts.current.clear();
      window.localStorage.setItem(accountSessionMarker, globalThis.crypto.randomUUID());
    } catch (reason) {
      if (reason instanceof AccountRequestError && [401, 403].includes(reason.status)) {
        setOverview(null);
        forgetTabCopy();
      }
      setError(reason instanceof Error ? reason.message : 'Could not sign out.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function enqueueImport(commands: SyncCommand[]) {
    if (!overview || running.current) throw new Error('Wait for sync to finish.');
    running.current = true;
    setBusy(true);
    let count = 0;
    try {
      const marker = window.localStorage.getItem(accountSessionMarker);
      for (const command of commands) {
        if (marker !== window.localStorage.getItem(accountSessionMarker)) break;
        try {
          await outbox.add(overview.account.id, command);
          count++;
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'Import paused.');
          break;
        }
      }
      const queued = await outbox.list(overview.account.id);
      if (marker === window.localStorage.getItem(accountSessionMarker))
        setOverview({ ...overview, queued });
      return count;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function choose(conflict: Conflict, choice: 'server' | 'incoming') {
    void run(async (account) => {
      const key = `${conflict.id}:${conflict.current_revision}:${choice}`;
      const id = attempts.current.get(key) ?? globalThis.crypto.randomUUID();
      attempts.current.set(key, id);
      await api.resolve(account.id, conflict, choice, id);
      attempts.current.delete(key);
    });
  }
  return (
    <ScrollView contentContainerStyle={s.content}>
      <Button label="Back to More" kind="ghost" onPress={onBack} />
      <Header title="Account sync" />
      <View style={s.card}>
        <Text style={s.overline}>DEVELOPMENT PREVIEW</Text>
        <Text style={styles.detail}>
          This screen does not upload workouts from the local-only app.
        </Text>
        {overview ? (
          <>
            <Text style={s.rowTitle}>{overview.account.email}</Text>
            <Text style={styles.detail}>
              {overview.queued.length} queued ·{' '}
              {cached ? 'Offline copy' : `${overview.conflicts.length} open conflicts`}
            </Text>
            <Button
              label="Upload queued changes"
              disabled={busy || cached || overview.queued.length === 0}
              onPress={() => void run((account) => uploadQueuedChanges(account.id, outbox, api))}
            />
            <Button
              label="Sign out"
              kind="ghost"
              disabled={busy || cached}
              onPress={() => void signOut()}
            />
          </>
        ) : (
          <Button
            label="Sign in with Google"
            disabled={busy}
            onPress={() => window.location.assign('/api/auth/google/start')}
          />
        )}
        <Button label="Refresh" kind="ghost" disabled={busy} onPress={() => void run()} />
        {error ? (
          <Text accessibilityRole="alert" style={styles.detail}>
            {error}
          </Text>
        ) : null}
      </View>
      {overview && (
        <AccountImportPanel
          key={overview.account.id}
          workspace={overview.workspace}
          busy={busy}
          enqueue={enqueueImport}
        />
      )}
      {overview?.conflicts.map((conflict) => (
        <View key={conflict.id} style={s.card}>
          <Text style={s.overline}>
            {conflict.kind === 'workout' ? 'WORKOUT CONFLICT' : 'EXERCISE CONFLICT'}
          </Text>
          <View style={styles.versions}>
            <View style={styles.version}>
              <Text style={s.overline}>SERVER VERSION</Text>
              <VersionDetails
                version={conflict.current_version}
                labels={overview.workspace.labels}
              />
              <Button
                label="Keep server version"
                kind="ghost"
                disabled={busy || !conflict.current_revision}
                onPress={() => choose(conflict, 'server')}
              />
            </View>
            <View style={styles.version}>
              <Text style={s.overline}>INCOMING EDIT</Text>
              <VersionDetails
                version={conflict.incoming_version}
                labels={overview.workspace.labels}
              />
              <Button
                label="Keep incoming edit"
                kind="ghost"
                disabled={busy || !conflict.current_revision}
                onPress={() => choose(conflict, 'incoming')}
              />
            </View>
          </View>
        </View>
      ))}
      {overview && (
        <WorkspaceEditor
          key={overview.account.id}
          workspace={overview.workspace}
          queued={overview.queued}
          busy={busy}
          save={async (command) => {
            if (running.current) throw new Error('Wait for sync to finish.');
            running.current = true;
            setBusy(true);
            try {
              const marker = window.localStorage.getItem(accountSessionMarker);
              await outbox.add(overview.account.id, command);
              const queued = await outbox.list(overview.account.id);
              if (marker !== window.localStorage.getItem(accountSessionMarker)) {
                throw new Error('The active session changed. Sign in again to check the queue.');
              }
              if (
                !queued.some(
                  (item) => item.command.payload.mutation_id === command.payload.mutation_id,
                )
              ) {
                throw new Error(
                  'The saved edit is not visible in the offline queue. Your editor has not been closed.',
                );
              }
              setOverview({ ...overview, queued });
            } finally {
              running.current = false;
              setBusy(false);
            }
          }}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  versions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  version: {
    flexGrow: 1,
    flexBasis: 250,
    gap: 8,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 10,
    padding: 10,
  },
  detail: { color: C.muted, fontSize: 14, marginVertical: 5 },
  entry: { borderTopWidth: 1, borderColor: C.line },
  set: { color: C.text, fontSize: 13, marginBottom: 4 },
});
