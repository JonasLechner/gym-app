import assert from 'node:assert/strict';
import test from 'node:test';
import { pendingWorkspace } from './accountPending';
import type { Workspace } from './accountWorkspace';
import type { QueuedCommand } from './accountSync';

const base: Workspace = {
  workouts: [],
  exercises: [],
  labels: { categories: { legs: 'Legs' }, exercises: {} },
};
const exercise: QueuedCommand = {
  sequence: 1,
  command: {
    kind: 'exercise',
    payload: {
      mutation_id: 'a',
      exercise_id: 'squat',
      base_revision: '0',
      exercise: { name: 'Squat', category_id: 'legs', archived: false },
    },
  },
};
const workout: QueuedCommand = {
  sequence: 2,
  command: {
    kind: 'workout',
    payload: {
      mutation_id: 'b',
      workout_id: 'day',
      base_revision: '0',
      operation: 'upsert',
      workout: {
        training_date: '2026-01-01',
        status: 'finished',
        exercises: [
          { id: 'entry', exercise_id: 'squat', sets: [{ id: 'set', weight_kg: '100', reps: '5' }] },
        ],
      },
    },
  },
};

test('offline exercise and workout are visible together without mutating server data', () => {
  const pending = pendingWorkspace(base, [exercise, workout]);
  assert.equal(pending.workouts.length, 1);
  assert.equal(pending.labels.exercises.squat, 'Squat');
  assert.equal(base.workouts.length, 0);
  assert.equal(base.labels.exercises.squat, undefined);
  assert.equal(pendingWorkspace(base, [workout]).workouts.length, 0);
});

test('a stale or conflicted delete never masks a newer server workout', () => {
  const saved = pendingWorkspace(base, [exercise, workout]);
  saved.workouts[0]!.revision = '2';
  const deletion: QueuedCommand = {
    sequence: 3,
    command: {
      kind: 'workout',
      payload: { mutation_id: 'c', workout_id: 'day', base_revision: '1', operation: 'delete' },
    },
  };
  assert.equal(pendingWorkspace(saved, [deletion]).workouts.length, 1);
  deletion.command.payload.base_revision = '2';
  assert.equal(
    pendingWorkspace(saved, [{ ...deletion, conflictId: 'conflict' }]).workouts.length,
    1,
  );
  assert.equal(pendingWorkspace(saved, [deletion]).workouts.length, 0);
  assert.equal(saved.workouts.length, 1);
});
