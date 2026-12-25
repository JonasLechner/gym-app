import type { WorkoutVersion } from './accountSync';
import { accountWorkoutSave, type Workspace } from './accountWorkspace';
import { exerciseNameKey } from './exercises';
import type { Workout } from './types';

export function accountWorkoutCommand(workout: Workout, workspace: Workspace, uuid: () => string) {
  const existing = workspace.workouts.find(({ id }) => id === workout.id);
  const priorEntries = new Set(existing?.value.exercises.map(({ id }) => id));
  const priorSets = new Set(
    existing?.value.exercises.flatMap(({ sets }) => sets.map(({ id }) => id)),
  );
  const version = accountWorkoutVersion(workout, workspace, existing?.value);
  for (const entry of version.exercises) {
    if (!priorEntries.has(entry.id)) entry.id = uuid();
    for (const set of entry.sets) if (!priorSets.has(set.id)) set.id = uuid();
  }
  return accountWorkoutSave(
    version,
    existing?.id ?? uuid(),
    existing?.revision ?? '0',
    uuid(),
    workspace,
  );
}

// Keep account IDs separate from the local exercise names used by existing screens.
export function accountWorkoutView(
  id: string,
  value: WorkoutVersion,
  workspace: Workspace,
): Workout {
  const library = new Map(workspace.exercises.map((item) => [item.id, item.value]));
  return {
    id,
    date: value.training_date,
    draft: value.status === 'draft',
    note: value.note ?? undefined,
    exercises: value.exercises.map((entry) => {
      const exercise = library.get(entry.exercise_id);
      if (!exercise) throw new Error('Workout references a missing account exercise.');
      return {
        id: entry.id,
        name: exercise.name,
        category: workspace.labels.categories[exercise.category_id]!,
        sets: entry.sets.map((set) => ({
          id: set.id,
          weight: Number(set.weight_kg),
          reps: Number(set.reps),
          comment: set.comment ?? undefined,
        })),
      };
    }),
  };
}

export function accountWorkoutVersion(
  workout: Workout,
  workspace: Workspace,
  previous?: WorkoutVersion,
): WorkoutVersion {
  const names = new Map<string, string>();
  for (const item of workspace.exercises) {
    for (const name of [item.value.name, ...(item.aliases ?? [])]) {
      const key = exerciseNameKey(name);
      const prior = names.get(key);
      if (prior !== undefined && prior !== item.id)
        throw new Error('Ambiguous account exercise name.');
      names.set(key, item.id);
    }
  }
  const previousEntries = new Map(previous?.exercises.map((entry) => [entry.id, entry]));
  return {
    training_date: workout.date,
    status: workout.draft ? 'draft' : 'finished',
    note: workout.note ?? null,
    exercises: workout.exercises.map((entry) => {
      const exerciseId = names.get(exerciseNameKey(entry.name));
      if (!exerciseId) throw new Error(`Exercise is missing from this account: ${entry.name}`);
      const old = previousEntries.get(entry.id);
      const oldSets = new Map(old?.sets.map((set) => [set.id, set]));
      return {
        id: entry.id,
        exercise_id: exerciseId,
        sets: entry.sets.map((set) => {
          const prior = oldSets.get(set.id);
          return {
            id: set.id,
            weight_kg:
              prior && Number(prior.weight_kg) === set.weight
                ? prior.weight_kg
                : String(set.weight),
            reps: String(set.reps),
            comment: set.comment ?? null,
          };
        }),
      };
    }),
  };
}
