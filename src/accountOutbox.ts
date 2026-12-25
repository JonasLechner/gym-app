import { exerciseNameKey } from './exercises';
import type { Outbox, QueuedCommand, SyncCommand } from './accountSync';

const databaseName = 'liftnotes-account-outbox-v1';
type StoredCommand = QueuedCommand & { accountId: string };

function trainingDate(command: SyncCommand) {
  return command.kind === 'workout' && command.payload.operation === 'upsert'
    ? command.payload.workout.training_date
    : undefined;
}

function target(command: SyncCommand) {
  return command.kind === 'workout'
    ? `workout:${command.payload.workout_id}`
    : `exercise:${command.payload.exercise_id}`;
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('commands', {
        keyPath: 'sequence',
        autoIncrement: true,
      });
      store.createIndex('byAccount', 'accountId');
      store.createIndex('byMutation', ['accountId', 'command.payload.mutation_id'], {
        unique: true,
      });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function createAccountOutbox(factory: IDBFactory = globalThis.indexedDB): Outbox {
  async function transaction<T>(
    mode: IDBTransactionMode,
    run: (
      store: IDBObjectStore,
      result: (value: T) => void,
      abort: (reason: Error) => void,
    ) => void,
  ): Promise<T> {
    const db = await openDatabase(factory);
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction('commands', mode);
        let output: T;
        tx.oncomplete = () => resolve(output);
        let reason: Error | undefined;
        tx.onabort = () =>
          reject(reason ?? tx.error ?? new Error('The offline queue write was cancelled.'));
        run(
          tx.objectStore('commands'),
          (value) => {
            output = value;
          },
          (error) => {
            reason = error;
            tx.abort();
          },
        );
      });
    } finally {
      db.close();
    }
  }
  function update(
    accountId: string,
    sequence: number,
    change: (store: IDBObjectStore, item: StoredCommand) => void,
  ) {
    return transaction<void>('readwrite', (store) => {
      const request = store.get(sequence);
      request.onsuccess = () => {
        const item: StoredCommand | undefined = request.result;
        if (item?.accountId === accountId) change(store, item);
      };
    });
  }
  return {
    list: (accountId) =>
      transaction('readonly', (store, result) => {
        const request = store.index('byAccount').getAll(accountId);
        request.onsuccess = () =>
          result((request.result as StoredCommand[]).sort((a, b) => a.sequence - b.sequence));
      }),
    add: (accountId, command: SyncCommand) =>
      transaction<void>('readwrite', (store, result, abort) => {
        // Check and insert in one transaction so stale tabs cannot stack edits to one target.
        const request = store.index('byAccount').getAll(accountId);
        request.onsuccess = () => {
          const existing: StoredCommand[] = request.result;
          if (existing.some((item) => target(item.command) === target(command))) {
            abort(new Error('This item already has a queued edit. Refresh to see it.'));
            return;
          }
          const date = trainingDate(command);
          if (date && existing.some((item) => trainingDate(item.command) === date)) {
            abort(new Error('An edit for that workout date is already queued.'));
            return;
          }
          if (command.kind === 'exercise') {
            const name = exerciseNameKey(command.payload.exercise.name);
            if (
              existing.some(
                ({ command: prior }) =>
                  prior.kind === 'exercise' &&
                  exerciseNameKey(prior.payload.exercise.name) === name,
              )
            ) {
              abort(new Error('That exercise name is already queued.'));
              return;
            }
          }
          const insert = store.add({ accountId, command });
          insert.onsuccess = () => {
            const check = store.index('byAccount').getAll(accountId);
            check.onsuccess = () => {
              if (
                !(check.result as StoredCommand[]).some((item) => item.sequence === insert.result)
              ) {
                abort(new Error('The saved edit could not be found in the offline queue.'));
                return;
              }
              result();
            };
          };
        };
      }),
    acknowledge: (accountId, sequence) =>
      update(accountId, sequence, (store) => {
        store.delete(sequence);
      }),
    markConflict: (accountId, sequence, conflictId) =>
      update(accountId, sequence, (store, item) => {
        store.put({ ...item, conflictId });
      }),
  };
}
