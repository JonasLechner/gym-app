import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { createAccountOutbox } from './accountOutbox';
import {
  createAccountApi,
  uploadQueuedChanges,
  type Conflict,
  type SyncCommand,
} from './accountSync';

test('session rejection and confirmed logout lock the app, but transient errors do not', async () => {
  let locks = 0;
  const api = (status: number) =>
    createAccountApi(
      async () => new Response(null, { status }),
      () => {
        locks++;
      },
    );
  for (const status of [401, 403, 503]) await assert.rejects(api(status).session());
  assert.equal(locks, 2);
  await assert.rejects(api(500).signOut('alice'));
  assert.equal(locks, 2);
  await api(204).signOut('alice');
  assert.equal(locks, 3);
});

const command = (mutation_id: string, workout_id = `workout-${mutation_id}`): SyncCommand => ({
  kind: 'workout',
  payload: { mutation_id, workout_id, operation: 'delete', base_revision: '2' },
});

test('concurrent tabs cannot queue two offline edits to the same target', async () => {
  const factory = new IDBFactory();
  const first = createAccountOutbox(factory);
  const second = createAccountOutbox(factory);
  const outcomes = await Promise.allSettled([
    first.add('alice', command('first', 'same-workout')),
    second.add('alice', command('second', 'same-workout')),
  ]);
  assert.equal(outcomes.filter((item) => item.status === 'fulfilled').length, 1);
  const failure = outcomes.find((item) => item.status === 'rejected');
  assert.match(String(failure?.reason), /already has a queued edit/);
  await second.add('bob', command('second', 'same-workout'));
  const [saved] = await first.list('alice');
  assert.ok(saved);
  await first.acknowledge('alice', saved.sequence);
  await second.add('alice', command('third', 'same-workout'));
  assert.equal((await first.list('alice')).length, 1);
});

test('queued changes survive reopening and are isolated by account', async () => {
  const factory = new IDBFactory();
  const writer = createAccountOutbox(factory);
  await writer.add('alice', command('first'));
  await writer.add('bob', command('first'));
  await writer.add('alice', command('second'));
  await assert.rejects(writer.add('alice', command('first', 'different-workout')), {
    name: 'ConstraintError',
  });
  const reader = createAccountOutbox(factory);
  const rows = await reader.list('alice');
  assert.deepEqual(
    rows.map(({ command }) => command.payload.mutation_id),
    ['first', 'second'],
  );
  await reader.acknowledge('bob', rows[0]!.sequence);
  await reader.markConflict('bob', rows[0]!.sequence, 'wrong');
  assert.deepEqual(await reader.list('alice'), rows);
  assert.equal((await reader.list('bob')).length, 1);
});

test('failed uploads retain the exact mutation for retry and leave later edits queued', async () => {
  const outbox = createAccountOutbox(new IDBFactory());
  await outbox.add('alice', command('first'));
  await outbox.add('alice', command('second'));
  const calls: SyncCommand[] = [];
  await assert.rejects(
    uploadQueuedChanges('alice', outbox, {
      async send(_account, item) {
        calls.push(item);
        throw new Error('Offline');
      },
      async conflicts() {
        return [];
      },
    }),
    /Offline/,
  );
  assert.deepEqual(calls, [command('first')]);
  assert.equal((await outbox.list('alice')).length, 2);
  await uploadQueuedChanges('alice', outbox, {
    async send(_account, item) {
      calls.push(item);
      return { result: 'applied' };
    },
    async conflicts() {
      return [];
    },
  });
  assert.deepEqual(calls, [command('first'), command('first'), command('second')]);
  assert.deepEqual(await outbox.list('alice'), []);
});

test('a persisted conflict blocks later uploads until its resolution is confirmed', async () => {
  const factory = new IDBFactory();
  const outbox = createAccountOutbox(factory);
  await outbox.add('alice', command('first'));
  await outbox.add('alice', command('second'));
  const conflict: Conflict = {
    id: 'conflict',
    kind: 'workout',
    current_revision: '3',
    current_version: { operation: 'delete' },
    incoming_version: { operation: 'delete' },
  };
  const calls: string[] = [];
  let open = true;
  const api = {
    async send(_account: string, item: SyncCommand) {
      calls.push(item.payload.mutation_id);
      return item.payload.mutation_id === 'first'
        ? { result: 'conflict' as const, conflict_id: conflict.id }
        : { result: 'applied' as const };
    },
    async conflicts() {
      return open ? [conflict] : [];
    },
  };
  await uploadQueuedChanges('alice', outbox, api);
  const reopened = createAccountOutbox(factory);
  assert.equal((await reopened.list('alice'))[0]!.conflictId, conflict.id);
  await uploadQueuedChanges('alice', reopened, api);
  assert.deepEqual(calls, ['first']);
  open = false;
  await uploadQueuedChanges('alice', reopened, api);
  assert.deepEqual(calls, ['first', 'second']);
  assert.deepEqual(await reopened.list('alice'), []);
});

test('API requests carry the expected account, do not follow redirects and reject unknown acknowledgements', async () => {
  const api = createAccountApi(async (path, options) => {
    assert.equal(path, '/api/sync/workouts');
    assert.equal(new Headers(options?.headers).get('x-liftnotes-account'), 'alice');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.cache, 'no-store');
    assert.deepEqual(JSON.parse(options?.body as string), command('first').payload);
    return Response.json({ result: 'unexpected' });
  });
  await assert.rejects(api.send('alice', command('first')), /still queued/);
});
