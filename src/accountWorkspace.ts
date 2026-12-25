import { exerciseNameKey } from './exercises';
import type { ExerciseVersion, SyncCommand, WorkoutVersion } from './accountSync';

type Item<T> = { id: string; revision: string; value: T };
export type Workspace = {
  workouts: Item<WorkoutVersion>[];
  exercises: (Item<ExerciseVersion> & { aliases?: string[] })[];
  labels: { exercises: Record<string, string>; categories: Record<string, string> };
};

const invalid = (): never => {
  throw new Error('Invalid account snapshot.');
};
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
const rows = (value: unknown) => (Array.isArray(value) ? value.map(record) : invalid());
const text = (value: unknown) => (typeof value === 'string' ? value : invalid());
const nullable = (value: unknown) => (value === null ? null : text(value));
const decimal = (value: unknown, pattern: RegExp) => {
  const string = text(value);
  return pattern.test(string) ? string : invalid();
};
const revision = (value: unknown) => decimal(value, /^[1-9]\d*$/);
const position = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid();

function group<T>(items: T[], parent: (item: T) => string, order: (item: T) => number) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = parent(item);
    const existing = groups.get(key);
    if (existing) existing.push(item);
    else groups.set(key, [item]);
  }
  for (const list of groups.values()) list.sort((a, b) => order(a) - order(b));
  return groups;
}

export function decodeAccountWorkspace(value: unknown): Workspace {
  const snapshot = record(value);
  const categories = Object.fromEntries(
    rows(snapshot.categories).map((row) => [text(row.id), text(row.name)]),
  );
  const exercises = rows(snapshot.exercises).map((row) => ({
    id: text(row.id),
    revision: revision(row.revision),
    aliases:
      row.aliases === undefined
        ? []
        : Array.isArray(row.aliases)
          ? row.aliases.map(text)
          : invalid(),
    value: {
      name: text(row.name),
      category_id: text(row.category_id),
      catalog_id: nullable(row.catalog_id),
      archived: nullable(row.archived_at) !== null,
    },
  }));
  const exerciseNames = Object.fromEntries(exercises.map((item) => [item.id, item.value.name]));
  const sets = group(
    rows(snapshot.sets),
    (row) => text(row.workout_exercise_id),
    (row) => position(row.position),
  );
  const entries = group(
    rows(snapshot.workoutExercises),
    (row) => text(row.workout_id),
    (row) => position(row.position),
  );
  const workouts = rows(snapshot.workouts).map((row): Item<WorkoutVersion> => {
    if (row.status !== 'draft' && row.status !== 'finished') return invalid();
    return {
      id: text(row.id),
      revision: revision(row.revision),
      value: {
        training_date: decimal(row.training_date, /^\d{4}-\d{2}-\d{2}$/),
        status: row.status,
        note: nullable(row.note),
        exercises: (entries.get(text(row.id)) ?? []).map((entry) => ({
          id: text(entry.id),
          exercise_id: text(entry.exercise_id),
          sets: (sets.get(text(entry.id)) ?? []).map((set) => ({
            id: text(set.id),
            weight_kg: decimal(set.weight_kg, /^\d+(?:\.\d+)?$/),
            reps: decimal(set.reps, /^\d+$/),
            comment: nullable(set.comment),
          })),
        })),
      },
    };
  });
  const workoutIds = new Set(workouts.map((item) => item.id));
  const exerciseIds = new Set(exercises.map((item) => item.id));
  const nested = workouts.flatMap((item) => item.value.exercises);
  const entryIds = new Set(nested.map((entry) => entry.id));
  if (
    workoutIds.size !== workouts.length ||
    exerciseIds.size !== exercises.length ||
    entryIds.size !== nested.length ||
    [...entries.keys()].some((key) => !workoutIds.has(key)) ||
    [...sets.keys()].some((key) => !entryIds.has(key)) ||
    nested.some((entry) => !exerciseIds.has(entry.exercise_id)) ||
    exercises.some((item) => !Object.hasOwn(categories, item.value.category_id))
  )
    return invalid();
  return { workouts, exercises, labels: { exercises: exerciseNames, categories } };
}

export function accountWorkoutSave(
  workout: WorkoutVersion,
  id: string,
  revision: string,
  mutationId: string,
  workspace: Workspace,
): SyncCommand {
  const date = new Date(`${workout.training_date}T00:00:00Z`);
  if (
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(workout.training_date) ||
    workout.training_date.startsWith('0000') ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== workout.training_date
  )
    throw new Error('Enter a valid training date (YYYY-MM-DD).');
  if (
    workspace.workouts.some(
      (item) => item.id !== id && item.value.training_date === workout.training_date,
    )
  )
    throw new Error('There is already a workout on that date.');
  const checkText = (value?: string | null) => {
    if (value && (value.length > 10_000 || value.includes('\0')))
      throw new Error('A note or comment is invalid.');
  };
  checkText(workout.note);
  if (workout.exercises.length > 500) throw new Error('Too many exercises.');
  const exercises = workout.exercises.map((entry) => {
    if (entry.sets.length > 500) throw new Error('Too many sets for an exercise.');
    return {
      ...entry,
      sets: entry.sets.map((set) => {
        checkText(set.comment);
        const weight = set.weight_kg.trim().replace(',', '.');
        const reps = set.reps.trim();
        if (!/^\d{1,32}(?:\.\d{1,32})?$/.test(weight))
          throw new Error('Enter a nonnegative weight in kilograms.');
        if (!/^(?:0|[1-9]\d{0,15})$/.test(reps) || !Number.isSafeInteger(Number(reps)))
          throw new Error('Enter a nonnegative whole number of reps.');
        return { ...set, weight_kg: weight, reps };
      }),
    };
  });
  if (workout.status === 'finished' && !exercises.some((entry) => entry.sets.length))
    throw new Error('A finished workout needs at least one set.');
  const payload = {
    workout_id: id,
    base_revision: revision,
    mutation_id: mutationId,
    operation: 'upsert' as const,
    workout: { ...workout, exercises },
  };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 1_000_000)
    throw new Error('This workout is too large to sync.');
  return { kind: 'workout', payload };
}

export function workoutNoteEdit(
  item: Item<WorkoutVersion>,
  note: string,
  mutationId: string,
): SyncCommand {
  if (note.length > 10_000 || note.includes('\0')) throw new Error('Workout note is invalid.');
  return {
    kind: 'workout',
    payload: {
      workout_id: item.id,
      base_revision: item.revision,
      mutation_id: mutationId,
      operation: 'upsert',
      workout: { ...item.value, note },
    },
  };
}

export function createAccountExercise(
  workspace: Workspace,
  name: string,
  categoryId: string,
  id: string,
  mutationId: string,
): SyncCommand {
  if (!Object.hasOwn(workspace.labels.categories, categoryId))
    throw new Error('Choose an account category.');
  const key = exerciseNameKey(name);
  if (
    workspace.exercises.some(({ value, aliases }) =>
      [value.name, ...(aliases ?? [])].some((candidate) => exerciseNameKey(candidate) === key),
    )
  ) {
    throw new Error('That exercise name is already in use or reserved.');
  }
  return exerciseEdit(
    {
      id,
      revision: '0',
      value: { name, category_id: categoryId, archived: false, catalog_id: null },
    },
    name,
    false,
    mutationId,
  );
}

export function exerciseEdit(
  item: Item<ExerciseVersion>,
  name: string,
  archived: boolean,
  mutationId: string,
): SyncCommand {
  const cleaned = name.trim();
  if (!cleaned || cleaned.length > 200 || cleaned.includes('\0'))
    throw new Error('Enter an exercise name between 1 and 200 characters.');
  return {
    kind: 'exercise',
    payload: {
      exercise_id: item.id,
      base_revision: item.revision,
      mutation_id: mutationId,
      exercise: { ...item.value, name: cleaned, archived },
    },
  };
}
