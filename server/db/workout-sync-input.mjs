export class SyncError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const invalid = (message) => {
  throw new SyncError(400, message);
};
const id = (value) => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value))
    invalid('Expected a lowercase UUID.');
  return value;
};
const revision = (value) => {
  if (
    typeof value !== 'string' ||
    !/^(?:0|[1-9][0-9]{0,18})$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  )
    invalid('Invalid revision.');
  return value;
};
const text = (value) => {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > 10_000 || value.includes('\0'))
    invalid('Invalid note or comment.');
  return value;
};
const object = (value, fields) => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.includes(key))
  )
    invalid('Unexpected workout sync fields.');
  return value;
};
const list = (value, max) => {
  if (!Array.isArray(value) || value.length > max) invalid('Invalid exercise or set list.');
  return value;
};
const uniqueId = (value, seen) => {
  const key = id(value);
  if (seen.has(key)) invalid('Duplicate entry or set ID.');
  seen.add(key);
  return key;
};

function workout(value) {
  const { training_date, status, note, exercises } = object(value, [
    'training_date',
    'status',
    'note',
    'exercises',
  ]);
  if (
    typeof training_date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(training_date) ||
    training_date.startsWith('0000')
  )
    invalid('Invalid training date.');
  const date = new Date(`${training_date}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== training_date)
    invalid('Invalid training date.');
  if (status !== 'draft' && status !== 'finished') invalid('Invalid workout status.');
  const entryIds = new Set();
  const setIds = new Set();
  const entries = list(exercises, 500).map((value) => {
    const entry = object(value, ['id', 'exercise_id', 'sets']);
    return {
      id: uniqueId(entry.id, entryIds),
      exercise_id: id(entry.exercise_id),
      sets: list(entry.sets, 500).map((value) => {
        const set = object(value, ['id', 'weight_kg', 'reps', 'comment']);
        if (typeof set.weight_kg !== 'string' || !/^\d{1,32}(?:\.\d{1,32})?$/.test(set.weight_kg))
          invalid('Weight must be a nonnegative decimal string.');
        if (
          typeof set.reps !== 'string' ||
          !/^(?:0|[1-9][0-9]{0,15})$/.test(set.reps) ||
          BigInt(set.reps) > 9007199254740991n
        )
          invalid('Reps must be a nonnegative integer string.');
        return {
          id: uniqueId(set.id, setIds),
          weight_kg: set.weight_kg,
          reps: set.reps,
          comment: text(set.comment),
        };
      }),
    };
  });
  if (status === 'finished' && !setIds.size) invalid('A finished workout needs at least one set.');
  return { training_date, status, note: text(note), exercises: entries };
}

export function parseWorkoutMutation(value) {
  const input = object(value, [
    'mutation_id',
    'workout_id',
    'base_revision',
    'operation',
    'workout',
  ]);
  if (
    !['upsert', 'delete'].includes(input.operation) ||
    (input.operation === 'delete' && input.workout !== undefined)
  )
    invalid('Invalid workout operation.');
  const result = {
    mutation_id: id(input.mutation_id),
    workout_id: id(input.workout_id),
    base_revision: revision(input.base_revision),
    operation: input.operation,
  };
  if (result.operation === 'upsert') result.workout = workout(input.workout);
  return result;
}

export { id as parseId, revision as parseRevision, object as parseObject };

export function parseConflictResolution(conflictId, value) {
  const input = object(value, ['mutation_id', 'expected_revision', 'choice']);
  if (!['server', 'incoming'].includes(input.choice))
    invalid('Choose the server or incoming version.');
  return {
    conflict_id: id(conflictId),
    mutation_id: id(input.mutation_id),
    expected_revision: revision(input.expected_revision),
    choice: input.choice,
  };
}
