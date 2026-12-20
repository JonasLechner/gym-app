import assert from 'node:assert/strict';
import test from 'node:test';
import { clearAccountTabCache, readAccountTabCache, writeAccountTabCache } from './accountTabCache';
import {
  accountWorkoutSave,
  createAccountExercise,
  decodeAccountWorkspace,
  exerciseEdit,
  workoutNoteEdit,
} from './accountWorkspace';

const snapshot = {
  categories: [{ id: 'legs', name: 'Legs' }],
  exercises: [
    {
      id: 'squat',
      name: 'Squat',
      category_id: 'legs',
      catalog_id: null,
      archived_at: null,
      revision: '4',
    },
  ],
  workouts: [
    {
      id: 'day',
      training_date: '2026-09-01',
      status: 'finished',
      note: null,
      revision: '9007199254740993',
    },
  ],
  workoutExercises: [{ id: 'entry', workout_id: 'day', exercise_id: 'squat', position: 0 }],
  sets: [
    {
      id: 'second',
      workout_exercise_id: 'entry',
      position: 1,
      weight_kg: '102.500000',
      reps: '5',
      comment: 'slow',
    },
    {
      id: 'first',
      workout_exercise_id: 'entry',
      position: 0,
      weight_kg: '100.000000',
      reps: '6',
      comment: null,
    },
  ],
};

test('account workout note edits retain the snapshot revision, ordered sets, and precise weights', () => {
  const workspace = decodeAccountWorkspace(snapshot);
  const item = workspace.workouts[0]!;
  const command = workoutNoteEdit(item, 'Keep this note', 'mutation');
  assert.equal(command.kind, 'workout');
  if (command.kind !== 'workout' || command.payload.operation !== 'upsert') assert.fail();
  assert.equal(command.payload.base_revision, '9007199254740993');
  assert.equal(command.payload.workout.note, 'Keep this note');
  assert.deepEqual(command.payload.workout.exercises[0]?.sets, [
    { id: 'first', weight_kg: '100.000000', reps: '6', comment: null },
    { id: 'second', weight_kg: '102.500000', reps: '5', comment: 'slow' },
  ]);
  assert.equal(item.value.note, null);
});

test('custom exercise creation uses an existing category and rejects reserved names', () => {
  const workspace = decodeAccountWorkspace(snapshot);
  workspace.exercises[0]!.aliases = ['Old Squat'];
  const command = createAccountExercise(workspace, ' Custom Squat ', 'legs', 'new', 'mutation');
  assert.deepEqual(command, {
    kind: 'exercise',
    payload: {
      exercise_id: 'new',
      base_revision: '0',
      mutation_id: 'mutation',
      exercise: { name: 'Custom Squat', category_id: 'legs', archived: false, catalog_id: null },
    },
  });
  assert.throws(
    () => createAccountExercise(workspace, 'old squat', 'legs', 'new', 'mutation'),
    /reserved/,
  );
  assert.throws(
    () => createAccountExercise(workspace, 'New', 'missing', 'new', 'mutation'),
    /category/,
  );
});

test('exercise edits preserve account exercise identity and can archive or restore', () => {
  const item = decodeAccountWorkspace(snapshot).exercises[0]!;
  assert.deepEqual(exerciseEdit(item, ' Front Squat ', true, 'mutation'), {
    kind: 'exercise',
    payload: {
      exercise_id: 'squat',
      base_revision: '4',
      mutation_id: 'mutation',
      exercise: { name: 'Front Squat', category_id: 'legs', catalog_id: null, archived: true },
    },
  });
  const archived = decodeAccountWorkspace({
    ...snapshot,
    exercises: [{ ...snapshot.exercises[0], archived_at: '2026-09-01T00:00:00Z' }],
  }).exercises[0]!;
  assert.equal(archived.value.archived, true);
  assert.throws(() => exerciseEdit(item, ' ', false, 'mutation'), /exercise name/);
});

test('the tab cache restores a validated workspace and can be cleared without touching the queue', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const account = { id: 'alice', email: 'alice@example.test' };
  assert.equal(readAccountTabCache(storage), null);
  writeAccountTabCache(storage, account, snapshot);
  assert.deepEqual(readAccountTabCache(storage), {
    account,
    workspace: decodeAccountWorkspace(snapshot),
  });
  assert.equal(readAccountTabCache(storage, 'signed-out-in-another-tab'), null);
  assert.equal(readAccountTabCache(storage), null);
  writeAccountTabCache(storage, account, {});
  assert.throws(() => readAccountTabCache(storage), /Invalid account snapshot/);
  clearAccountTabCache(storage);
  assert.equal(readAccountTabCache(storage), null);
});

test('account workout saves reject occupied dates and empty finished workouts', () => {
  const workspace = decodeAccountWorkspace(snapshot);
  const workout = workspace.workouts[0]!.value;
  assert.throws(
    () => accountWorkoutSave(workout, 'new', '0', 'mutation', workspace),
    /already a workout/,
  );
  assert.throws(
    () => accountWorkoutSave({ ...workout, exercises: [] }, 'day', '1', 'mutation', workspace),
    /at least one set/,
  );
  const command = accountWorkoutSave(
    { ...workout, status: 'draft', exercises: [] },
    'day',
    '1',
    'mutation',
    workspace,
  );
  assert.equal(command.payload.base_revision, '1');
});

test('an incomplete snapshot is rejected instead of preparing a lossy workout edit', () => {
  assert.throws(
    () => decodeAccountWorkspace({ ...snapshot, workoutExercises: [] }),
    /Invalid account snapshot/,
  );
  assert.throws(
    () => decodeAccountWorkspace({ ...snapshot, exercises: [] }),
    /Invalid account snapshot/,
  );
});
