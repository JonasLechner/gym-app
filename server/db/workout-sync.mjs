import { randomUUID } from 'node:crypto';
import { fail, first, publishChange, runSyncMutation } from './sync-mutation.mjs';

const mutation = (db, userId, kind, input, run) =>
  runSyncMutation(
    db,
    userId,
    kind,
    input,
    'Workout date, entry, or set ID is already in use.',
    run,
  );

const rowById = (tx, userId, workoutId) =>
  first(
    tx,
    `SELECT id, revision::text, deleted_at IS NOT NULL AS deleted
  FROM liftnotes.workouts WHERE user_id = $1 AND id = $2`,
    [userId, workoutId],
  );
const rowByDate = (tx, userId, date) =>
  first(
    tx,
    `SELECT id, revision::text, false AS deleted
  FROM liftnotes.workouts WHERE user_id = $1 AND training_date = $2 AND deleted_at IS NULL`,
    [userId, date],
  );

async function readVersion(tx, userId, row) {
  if (row.deleted) return { workout_id: row.id, operation: 'delete' };
  const workout = await first(
    tx,
    `SELECT training_date::text, status, note FROM liftnotes.workouts
    WHERE user_id = $1 AND id = $2`,
    [userId, row.id],
  );
  const { rows } = await tx.query(
    `SELECT e.id, e.exercise_id, COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'weight_kg', s.weight_kg::text, 'reps', s.reps::text, 'comment', s.comment) ORDER BY s.position)
      FROM liftnotes.workout_sets s WHERE (s.user_id, s.workout_exercise_id) = (e.user_id, e.id)), '[]'::jsonb) AS sets
    FROM liftnotes.workout_exercises e WHERE e.user_id = $1 AND e.workout_id = $2 ORDER BY e.position`,
    [userId, row.id],
  );
  return { workout_id: row.id, operation: 'upsert', workout: { ...workout, exercises: rows } };
}

async function requireOwnedExercises(tx, userId, version) {
  if (version.operation === 'delete') return;
  const ids = [...new Set(version.workout.exercises.map((e) => e.exercise_id))];
  const { rows } = await tx.query(
    'SELECT id FROM liftnotes.exercises WHERE user_id = $1 AND id = ANY($2::uuid[])',
    [userId, ids],
  );
  if (rows.length !== ids.length) fail(422, 'A workout references an unavailable exercise.');
}

async function saveVersion(tx, userId, workoutId, version) {
  const args = [userId, workoutId];
  if (version.operation === 'delete') {
    return (
      await first(
        tx,
        `UPDATE liftnotes.workouts SET deleted_at = COALESCE(deleted_at, now()), revision = revision + 1
      WHERE user_id = $1 AND id = $2 RETURNING revision::text`,
        args,
      )
    ).revision;
  }
  const { training_date, status, note, exercises } = version.workout;
  const saved = await first(
    tx,
    `INSERT INTO liftnotes.workouts (user_id, id, training_date, status, note)
    VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, id) DO UPDATE SET
    training_date = EXCLUDED.training_date, status = EXCLUDED.status, note = EXCLUDED.note,
    deleted_at = NULL, revision = workouts.revision + 1 RETURNING revision::text`,
    [...args, training_date, status, note],
  );
  await tx.query(
    'DELETE FROM liftnotes.workout_exercises WHERE user_id = $1 AND workout_id = $2',
    args,
  );
  const entries = JSON.stringify(exercises);
  await tx.query(
    `INSERT INTO liftnotes.workout_exercises (user_id, id, workout_id, exercise_id, position)
    SELECT $1, (e->>'id')::uuid, $2, (e->>'exercise_id')::uuid, ord - 1
    FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS x(e, ord)`,
    [...args, entries],
  );
  await tx.query(
    `INSERT INTO liftnotes.workout_sets (user_id, id, workout_exercise_id, position, weight_kg, reps, comment)
    SELECT $1, (s->>'id')::uuid, (e->>'id')::uuid, ord - 1, (s->>'weight_kg')::numeric, (s->>'reps')::bigint, s->>'comment'
    FROM jsonb_array_elements($2::jsonb) AS x(e)
    CROSS JOIN LATERAL jsonb_array_elements(e->'sets') WITH ORDINALITY AS y(s, ord)`,
    [userId, entries],
  );
  return saved.revision;
}

async function publish(tx, userId, mutationId, workoutId, revision, operation) {
  const cursor = await publishChange(
    tx,
    userId,
    mutationId,
    'workout',
    workoutId,
    revision,
    operation,
  );
  return { result: 'applied', workout_id: workoutId, revision, cursor, operation };
}

export function pushWorkout(db, userId, input) {
  return mutation(db, userId, 'push', input, async (tx) => {
    const { workout_id, mutation_id, base_revision, operation } = input;
    const version =
      operation === 'upsert'
        ? { workout_id, operation, workout: input.workout }
        : { workout_id, operation };
    await requireOwnedExercises(tx, userId, version);
    const current = await rowById(tx, userId, workout_id);
    if (!current && (base_revision !== '0' || operation === 'delete'))
      fail(409, 'This workout is no longer available. Refresh before retrying.');
    const occupied =
      operation === 'upsert' ? await rowByDate(tx, userId, input.workout.training_date) : null;
    // Moving an existing workout must not implicitly discard a different workout.
    if (current && occupied && current.id !== occupied.id)
      fail(409, 'The destination date already has a workout.');
    const competing = current ?? occupied;
    if (
      competing &&
      (!current ||
        current.revision !== base_revision ||
        (current.deleted && operation === 'upsert'))
    ) {
      const conflictId = randomUUID();
      await tx.query(
        `INSERT INTO liftnotes.sync_conflicts
        (user_id, id, mutation_id, entity_type, entity_id, base_revision, server_revision, server_version, incoming_version)
        VALUES ($1, $2, $3, 'workout', $4, $5, $6, $7, $8)`,
        [
          userId,
          conflictId,
          mutation_id,
          competing.id,
          base_revision,
          competing.revision,
          await readVersion(tx, userId, competing),
          version,
        ],
      );
      return {
        result: 'conflict',
        conflict_id: conflictId,
        workout_id: competing.id,
        submitted_workout_id: workout_id,
      };
    }
    const revision = await saveVersion(tx, userId, workout_id, version);
    return publish(tx, userId, mutation_id, workout_id, revision, operation);
  });
}

export function listWorkoutConflicts(db, userId) {
  return db.transaction(async (tx) => {
    await tx.query('SELECT id FROM liftnotes.users WHERE id = $1 FOR SHARE', [userId]);
    const { rows } = await tx.query(
      `SELECT id, entity_id, server_revision::text, server_version, incoming_version
      FROM liftnotes.sync_conflicts WHERE user_id = $1 AND entity_type = 'workout' AND resolved_at IS NULL ORDER BY id`,
      [userId],
    );
    const conflicts = [];
    for (const row of rows) {
      const current = await rowById(tx, userId, row.entity_id);
      conflicts.push({
        ...row,
        current_revision: current?.revision ?? null,
        current_version: current ? await readVersion(tx, userId, current) : null,
      });
    }
    return conflicts;
  });
}

export function resolveWorkoutConflict(db, userId, input) {
  return mutation(db, userId, 'resolve', input, async (tx) => {
    const row = await first(
      tx,
      `SELECT entity_id, incoming_version FROM liftnotes.sync_conflicts
      WHERE user_id = $1 AND id = $2 AND entity_type = 'workout' AND resolved_at IS NULL`,
      [userId, input.conflict_id],
    );
    if (!row) fail(404, 'Open workout conflict not found.');
    const current = await rowById(tx, userId, row.entity_id);
    if (!current || current.revision !== input.expected_revision)
      fail(409, 'The workout changed again. Refresh the conflict before choosing.');
    const version =
      input.choice === 'incoming' ? row.incoming_version : await readVersion(tx, userId, current);
    await requireOwnedExercises(tx, userId, version);
    const revision = await saveVersion(tx, userId, current.id, version);
    await tx.query(
      'UPDATE liftnotes.sync_conflicts SET resolved_at = now() WHERE user_id = $1 AND id = $2',
      [userId, input.conflict_id],
    );
    return {
      ...(await publish(tx, userId, input.mutation_id, current.id, revision, version.operation)),
      submitted_workout_id: row.incoming_version.workout_id,
    };
  });
}
