import type { QueuedCommand } from './accountSync';
import type { Workspace } from './accountWorkspace';

// Project queued edits for display only. Never replace the server snapshot or advance its revisions.
export function pendingWorkspace(base: Workspace, queue: QueuedCommand[]): Workspace {
  const workouts = new Map(base.workouts.map((item) => [item.id, item]));
  const exercises = new Map(base.exercises.map((item) => [item.id, item]));
  const names = { ...base.labels.exercises };
  for (const { command, conflictId } of queue) {
    if (conflictId) continue;
    if (command.kind === 'exercise') {
      const { exercise_id: id, exercise: value, base_revision: revision } = command.payload;
      const prior = exercises.get(id);
      if ((prior?.revision ?? '0') !== revision) continue;
      const aliases = [...(prior?.aliases ?? [])];
      if (prior && prior.value.name !== value.name) aliases.push(prior.value.name);
      exercises.set(id, { id, revision, value, aliases });
      names[id] = value.name;
    } else {
      const payload = command.payload;
      const id = payload.workout_id;
      if ((workouts.get(id)?.revision ?? '0') !== payload.base_revision) continue;
      if (payload.operation === 'delete') workouts.delete(id);
      else {
        const value = payload.workout;
        if (value.exercises.some((entry) => !exercises.has(entry.exercise_id))) continue;
        if (
          [...workouts.values()].some(
            (item) => item.id !== id && item.value.training_date === value.training_date,
          )
        )
          continue;
        workouts.set(id, { id, revision: payload.base_revision, value });
      }
    }
  }
  return {
    ...base,
    workouts: [...workouts.values()].sort((a, b) =>
      b.value.training_date.localeCompare(a.value.training_date),
    ),
    exercises: [...exercises.values()],
    labels: { ...base.labels, exercises: names },
  };
}
