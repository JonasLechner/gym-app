// The caller obtains accountId from the validated session, never the request payload.
export function readSnapshot(db, accountId) {
  return db.transaction(async (tx) => {
    // Reconciliation locks this account until commit; future sync writes must use the same lock.
    await tx.query('SELECT liftnotes.reconcile_starter_library($1)', [accountId]);
    const read = async (sql) => (await tx.query(sql, [accountId])).rows;
    const [{ cursor }] = await read(
      'SELECT sync_sequence::text AS cursor FROM liftnotes.users WHERE id = $1',
    );
    const [settings] = await read(
      'SELECT timer_enabled, revision::text FROM liftnotes.user_settings WHERE user_id = $1',
    );
    const categories = await read(
      'SELECT id, name, color, revision::text FROM liftnotes.exercise_categories WHERE user_id = $1 ORDER BY name, id',
    );
    const exercises =
      await read(`SELECT e.id, e.catalog_id, e.category_id, n.name, e.archived_at, e.revision::text,
      ARRAY(SELECT a.name FROM liftnotes.exercise_names a WHERE (a.user_id, a.exercise_id) = (e.user_id, e.id) AND NOT a.is_primary ORDER BY a.normalized_name) AS aliases
      FROM liftnotes.exercises e
      JOIN liftnotes.exercise_names n ON (n.user_id, n.exercise_id) = (e.user_id, e.id) AND n.is_primary
      WHERE e.user_id = $1 ORDER BY n.normalized_name`);
    const workouts = await read(`SELECT id, training_date::text, status, note, revision::text
      FROM liftnotes.workouts WHERE user_id = $1 AND deleted_at IS NULL ORDER BY training_date DESC`);
    const workoutExercises = await read(`SELECT x.id, x.workout_id, x.exercise_id, x.position
      FROM liftnotes.workout_exercises x JOIN liftnotes.workouts w ON (w.user_id, w.id) = (x.user_id, x.workout_id)
      WHERE x.user_id = $1 AND w.deleted_at IS NULL ORDER BY x.workout_id, x.position`);
    const sets =
      await read(`SELECT s.id, s.workout_exercise_id, s.position, s.weight_kg::text, s.reps::text, s.comment
      FROM liftnotes.workout_sets s
      JOIN liftnotes.workout_exercises x ON (x.user_id, x.id) = (s.user_id, s.workout_exercise_id)
      JOIN liftnotes.workouts w ON (w.user_id, w.id) = (x.user_id, x.workout_id)
      WHERE s.user_id = $1 AND w.deleted_at IS NULL ORDER BY s.workout_exercise_id, s.position`);
    const routines = await read(`SELECT id, name, revision::text FROM liftnotes.routines
      WHERE user_id = $1 AND deleted_at IS NULL ORDER BY name, id`);
    const routineExercises = await read(`SELECT x.routine_id, x.exercise_id, x.position
      FROM liftnotes.routine_exercises x JOIN liftnotes.routines r ON (r.user_id, r.id) = (x.user_id, x.routine_id)
      WHERE x.user_id = $1 AND r.deleted_at IS NULL ORDER BY x.routine_id, x.position`);
    return {
      cursor,
      settings,
      categories,
      exercises,
      workouts,
      workoutExercises,
      sets,
      routines,
      routineExercises,
    };
  });
}
