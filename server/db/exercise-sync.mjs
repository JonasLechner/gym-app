import { randomUUID } from 'node:crypto';
import { fail, first, publishChange, runSyncMutation } from './sync-mutation.mjs';
import { parseId, parseObject, parseRevision } from './workout-sync-input.mjs';

export function parseExerciseMutation(value) {
  const input = parseObject(value, ['mutation_id', 'exercise_id', 'base_revision', 'exercise']);
  const exercise = parseObject(input.exercise, ['name', 'category_id', 'archived', 'catalog_id']);
  const name = typeof exercise.name === 'string' ? exercise.name.trim() : '';
  if (!name || name.length > 200 || name.includes('\0') || typeof exercise.archived !== 'boolean')
    fail(400, 'Invalid exercise name or archive state.');
  const catalog_id = exercise.catalog_id ?? null;
  if (
    catalog_id !== null &&
    (typeof catalog_id !== 'string' ||
      catalog_id.length > 200 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(catalog_id))
  )
    fail(400, 'Invalid catalog ID.');
  return {
    mutation_id: parseId(input.mutation_id),
    exercise_id: parseId(input.exercise_id),
    base_revision: parseRevision(input.base_revision),
    exercise: {
      name,
      category_id: parseId(exercise.category_id),
      archived: exercise.archived,
      catalog_id,
    },
  };
}

const mutation = (db, userId, kind, input, run) =>
  runSyncMutation(
    db,
    userId,
    kind,
    input,
    'An exercise already uses that name or catalog entry.',
    run,
  );

async function currentExercise(tx, userId, id) {
  const row = await first(
    tx,
    `SELECT e.revision::text, e.category_id, e.catalog_id, e.archived_at IS NOT NULL AS archived, n.name
    FROM liftnotes.exercises e JOIN liftnotes.exercise_names n
      ON (n.user_id, n.exercise_id) = (e.user_id, e.id) AND n.is_primary
    WHERE e.user_id = $1 AND e.id = $2`,
    [userId, id],
  );
  if (!row) return null;
  const { revision, ...exercise } = row;
  return { revision, version: { exercise_id: id, exercise } };
}

async function verifyReferences(tx, userId, exercise) {
  if (
    !(await first(
      tx,
      'SELECT id FROM liftnotes.exercise_categories WHERE user_id = $1 AND id = $2',
      [userId, exercise.category_id],
    ))
  )
    fail(422, 'The exercise category is unavailable.');
  if (
    exercise.catalog_id !== null &&
    !(await first(tx, 'SELECT id FROM liftnotes.exercise_catalog WHERE id = $1', [
      exercise.catalog_id,
    ]))
  )
    fail(422, 'The catalog entry is unavailable.');
}

async function save(tx, userId, version, current, mutationId) {
  const {
    exercise_id: id,
    exercise: { name, category_id, archived, catalog_id },
  } = version;
  await verifyReferences(tx, userId, version.exercise);
  if (current && current.version.exercise.catalog_id !== catalog_id)
    fail(409, 'An existing exercise cannot change its catalog identity.');
  const { revision } = await first(
    tx,
    `INSERT INTO liftnotes.exercises AS e
    (user_id, id, catalog_id, category_id, archived_at)
    VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END)
    ON CONFLICT (user_id, id) DO UPDATE SET category_id = EXCLUDED.category_id,
      archived_at = CASE WHEN $5 THEN COALESCE(e.archived_at, now()) END, revision = e.revision + 1
    RETURNING revision::text`,
    [userId, id, catalog_id, category_id, archived],
  );
  await tx.query(
    'UPDATE liftnotes.exercise_names SET is_primary = false WHERE user_id = $1 AND exercise_id = $2 AND is_primary',
    [userId, id],
  );
  const claimed = await first(
    tx,
    `INSERT INTO liftnotes.exercise_names AS n (user_id, exercise_id, name, is_primary)
    VALUES ($1, $2, $3, true) ON CONFLICT (user_id, normalized_name) DO UPDATE SET name = EXCLUDED.name, is_primary = true
    WHERE n.exercise_id = EXCLUDED.exercise_id RETURNING exercise_id`,
    [userId, id, name],
  );
  if (!claimed) fail(409, 'Another exercise already uses or reserves that name.');
  const cursor = await publishChange(tx, userId, mutationId, 'exercise', id, revision, 'upsert');
  return { result: 'applied', exercise_id: id, revision, cursor };
}

export function pushExercise(db, userId, input) {
  return mutation(db, userId, 'exercise-push', input, async (tx) => {
    const { exercise_id, exercise, base_revision, mutation_id } = input;
    const current = await currentExercise(tx, userId, exercise_id);
    if (!current && base_revision !== '0') fail(409, 'This exercise is no longer available.');
    const incoming = { exercise_id, exercise };
    if (current && current.revision !== base_revision) {
      await verifyReferences(tx, userId, exercise);
      if (current.version.exercise.catalog_id !== exercise.catalog_id)
        fail(409, 'An existing exercise cannot change its catalog identity.');
      const conflictId = randomUUID();
      await tx.query(
        `INSERT INTO liftnotes.sync_conflicts
        (user_id, id, mutation_id, entity_type, entity_id, base_revision, server_revision, server_version, incoming_version)
        VALUES ($1, $2, $3, 'exercise', $4, $5, $6, $7, $8)`,
        [
          userId,
          conflictId,
          mutation_id,
          exercise_id,
          base_revision,
          current.revision,
          current.version,
          incoming,
        ],
      );
      return { result: 'conflict', conflict_id: conflictId, exercise_id };
    }
    return save(tx, userId, incoming, current, mutation_id);
  });
}

export function listExerciseConflicts(db, userId) {
  return db.transaction(async (tx) => {
    await tx.query('SELECT id FROM liftnotes.users WHERE id = $1 FOR SHARE', [userId]);
    const { rows } = await tx.query(
      `SELECT id, entity_id, server_revision::text, server_version, incoming_version
      FROM liftnotes.sync_conflicts WHERE user_id = $1 AND entity_type = 'exercise' AND resolved_at IS NULL ORDER BY id`,
      [userId],
    );
    const conflicts = [];
    for (const row of rows) {
      const current = await currentExercise(tx, userId, row.entity_id);
      conflicts.push({
        ...row,
        current_revision: current?.revision ?? null,
        current_version: current?.version ?? null,
      });
    }
    return conflicts;
  });
}

export function resolveExerciseConflict(db, userId, input) {
  return mutation(db, userId, 'exercise-resolve', input, async (tx) => {
    const row = await first(
      tx,
      `SELECT entity_id, incoming_version FROM liftnotes.sync_conflicts
      WHERE user_id = $1 AND id = $2 AND entity_type = 'exercise' AND resolved_at IS NULL`,
      [userId, input.conflict_id],
    );
    if (!row) fail(404, 'Open exercise conflict not found.');
    const current = await currentExercise(tx, userId, row.entity_id);
    if (!current || current.revision !== input.expected_revision)
      fail(409, 'The exercise changed again. Refresh the conflict before choosing.');
    const version = input.choice === 'incoming' ? row.incoming_version : current.version;
    const result = await save(tx, userId, version, current, input.mutation_id);
    await tx.query(
      'UPDATE liftnotes.sync_conflicts SET resolved_at = now() WHERE user_id = $1 AND id = $2',
      [userId, input.conflict_id],
    );
    return result;
  });
}
