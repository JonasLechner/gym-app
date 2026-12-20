import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { createAccountOutbox } from './accountOutbox';
import { uploadQueuedChanges } from './accountSync';
import {
  accountWorkoutCommand,
  accountWorkoutVersion,
  accountWorkoutView,
} from './accountWorkoutAdapter';
import type { Workspace } from './accountWorkspace';
import type { WorkoutVersion } from './accountSync';

const workspace: Workspace = {
  workouts: [],
  exercises: [
    {
      id: 'squat',
      revision: '2',
      aliases: ['Old Squat'],
      value: { name: 'Squat', category_id: 'legs', archived: true },
    },
  ],
  labels: { categories: { legs: 'Legs' }, exercises: { squat: 'Squat' } },
};
const version: WorkoutVersion = {
  training_date: '2026-09-01',
  status: 'finished',
  note: 'Session',
  exercises: [
    {
      id: 'entry',
      exercise_id: 'squat',
      sets: [{ id: 'set', weight_kg: '123.4567890123456789', reps: '5', comment: 'Slow' }],
    },
  ],
};

test('account workouts retain precise unchanged weights and archived exercise identity through the screen model', () => {
  const view = accountWorkoutView('workout', version, workspace);
  assert.equal(view.exercises[0]?.name, 'Squat');
  assert.equal(view.exercises[0]?.category, 'Legs');
  view.exercises[0]!.name = 'Old Squat';
  assert.deepEqual(accountWorkoutVersion(view, workspace, version), version);
  view.exercises[0]!.sets[0]!.weight = 125.25;
  assert.equal(
    accountWorkoutVersion(view, workspace, version).exercises[0]?.sets[0]?.weight_kg,
    '125.25',
  );
});

test('a finished workout from the screen survives reopening the queue and uploads unchanged', async () => {
  const factory = new IDBFactory();
  const view = accountWorkoutView('local-workout', version, workspace);
  let sequence = 0;
  const command = accountWorkoutCommand(
    view,
    workspace,
    () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
  );
  assert.equal(command.payload.base_revision, '0');
  if (command.kind !== 'workout' || command.payload.operation !== 'upsert') assert.fail();
  assert.notEqual(command.payload.workout_id, view.id);
  assert.equal(command.payload.workout.exercises[0]?.exercise_id, 'squat');
  assert.equal(command.payload.workout.exercises[0]?.sets[0]?.comment, 'Slow');
  await createAccountOutbox(factory).add('account', command);
  const reopened = createAccountOutbox(factory);
  await uploadQueuedChanges('account', reopened, {
    async send(account, queued) {
      assert.equal(account, 'account');
      assert.deepEqual(queued, command);
      return { result: 'applied' };
    },
    async conflicts() {
      return [];
    },
  });
  assert.deepEqual(await reopened.list('account'), []);
});

test('missing account exercise references fail before a workout can be submitted', () => {
  const view = accountWorkoutView('workout', version, workspace);
  view.exercises[0]!.name = 'Missing';
  assert.throws(() => accountWorkoutVersion(view, workspace, version), /missing from this account/);
});
