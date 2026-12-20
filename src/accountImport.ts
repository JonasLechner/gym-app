import { validateBackup } from './backupValidation';
import type { WorkoutVersion } from './accountSync';
import type { Workspace } from './accountWorkspace';
import { exerciseNameKey } from './exercises';

// Compare content rather than device-specific IDs. Preserve set order and repeated sets.
function canonicalWeight(value: string) {
  const [whole = '0', fraction = ''] = value.split('.');
  const decimals = fraction.replace(/0+$/, '');
  return `${whole.replace(/^0+(?=\d)/, '')}${decimals ? `.${decimals}` : ''}`;
}

function content(workout: WorkoutVersion) {
  return JSON.stringify([
    workout.status,
    workout.note ?? '',
    workout.exercises.map((entry) => [
      entry.exercise_id,
      entry.sets.map((set) => [canonicalWeight(set.weight_kg), set.reps, set.comment ?? '']),
    ]),
  ]);
}

export function planAccountImport(input: unknown, workspace: Workspace, newId: () => string) {
  const backup = validateBackup(input);
  const definitions = new Map<string, string>();
  for (const { id, value, aliases } of workspace.exercises) {
    for (const name of [value.name, ...(aliases ?? [])]) {
      const key = exerciseNameKey(name);
      const prior = definitions.get(key);
      if (prior !== undefined && prior !== id)
        throw new Error(`Ambiguous account exercise name: ${name}`);
      definitions.set(key, id);
    }
  }
  const days = new Map(workspace.workouts.map((item) => [item.value.training_date, item]));
  const additions: WorkoutVersion[] = [];
  const conflicts: { current: Workspace['workouts'][number]; incoming: WorkoutVersion }[] = [];
  const blocked: { date: string; exerciseNames: string[] }[] = [];
  const missingCategories = new Map<string, { name: string; categories: Set<string> }>();
  let duplicates = 0;
  const seen = new Set<string>();
  for (const workout of backup.workouts) {
    if (seen.has(workout.date))
      throw new Error('The backup contains multiple workouts on the same date.');
    seen.add(workout.date);
    const missing = new Set<string>();
    const exercises = workout.exercises.map((entry) => {
      const exerciseId = definitions.get(exerciseNameKey(entry.name));
      if (!exerciseId) {
        missing.add(entry.name);
        const key = exerciseNameKey(entry.name);
        const found = missingCategories.get(key) ?? {
          name: entry.name,
          categories: new Set<string>(),
        };
        found.categories.add(exerciseNameKey(entry.category));
        missingCategories.set(key, found);
      }
      return {
        id: newId(),
        exercise_id: exerciseId ?? '',
        sets: entry.sets.map((set) => ({
          id: newId(),
          weight_kg: String(set.weight),
          reps: String(set.reps),
          comment: set.comment,
        })),
      };
    });
    if (missing.size) {
      blocked.push({ date: workout.date, exerciseNames: [...missing] });
      continue;
    }
    const incoming: WorkoutVersion = {
      training_date: workout.date,
      status: workout.draft ? 'draft' : 'finished',
      note: workout.note,
      exercises,
    };
    const current = days.get(workout.date);
    if (!current) additions.push(incoming);
    else if (content(current.value) === content(incoming)) duplicates++;
    else conflicts.push({ current, incoming });
  }
  const suggestedExercises = [...missingCategories.values()].flatMap(({ name, categories }) => {
    if (categories.size !== 1) return [];
    const matches = Object.entries(workspace.labels.categories).filter(([, label]) =>
      categories.has(exerciseNameKey(label)),
    );
    return matches.length === 1 ? [{ name, categoryId: matches[0]![0] }] : [];
  });
  return { additions, conflicts, blocked, duplicates, suggestedExercises };
}
