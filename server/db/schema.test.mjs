import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(
  new URL('./migrations/001_accounts_and_workouts.sql', import.meta.url),
  'utf8',
);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [alice, bob, legs, otherCategory, squat, otherExercise, workout, otherWorkout, entry, set] =
  Array.from({ length: 10 }, (_, n) => uuid(n + 1));

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(migration);
  await db.exec('SET search_path TO liftnotes, pg_catalog');
  await db.query(
    `INSERT INTO users (id, email, email_verified_at)
    VALUES ($1, 'same@example.test', now()), ($2, 'same@example.test', now())`,
    [alice, bob],
  );
  await db.query(
    `INSERT INTO exercise_categories (user_id, id, name, color)
    VALUES ($1, $2, 'Legs', '#123456'), ($3, $4, 'Private category', '#456')`,
    [alice, legs, bob, otherCategory],
  );
  await db.exec(`INSERT INTO exercise_catalog VALUES ('barbell-squat', 'Barbell Squat', 'legs')`);
  await db.query(
    `INSERT INTO exercises (user_id, id, category_id, catalog_id)
    VALUES ($1, $2, $3, 'barbell-squat'), ($4, $5, $6, null)`,
    [alice, squat, legs, bob, otherExercise, otherCategory],
  );
  await db.query(
    `INSERT INTO exercise_names (user_id, exercise_id, name, is_primary)
    VALUES ($1, $2, 'Barbell Squat', true), ($3, $4, 'Barbell Squat', true)`,
    [alice, squat, bob, otherExercise],
  );
  await db.query(
    `INSERT INTO workouts (user_id, id, training_date, status)
    VALUES ($1, $2, '2026-04-04', 'draft'), ($3, $4, '2026-04-04', 'draft')`,
    [alice, workout, bob, otherWorkout],
  );
  await db.query(`INSERT INTO workout_exercises VALUES ($1, $2, $3, $4, 0)`, [
    alice,
    entry,
    workout,
    squat,
  ]);
  await db.query(`INSERT INTO workout_sets VALUES ($1, $2, $3, 0, 62.125, 8, 'Keep this')`, [
    alice,
    set,
    entry,
  ]);
  return db;
}

const violates = (promise, code) => assert.rejects(promise, (error) => error.code === code);

test('provider identities are unique independently of email', async (t) => {
  const db = await fixture(t);
  await db.query(`INSERT INTO auth_identities VALUES ('google', 'google-account-a', $1)`, [alice]);
  await violates(
    db.query(`INSERT INTO auth_identities VALUES ('google', 'google-account-a', $1)`, [bob]),
    '23505',
  );
  await db.query(`INSERT INTO auth_identities VALUES ('google', 'google-account-b', $1)`, [bob]);
  assert.equal((await db.query('SELECT * FROM auth_identities')).rows.length, 2);
});

test('private relationships cannot reference a different account', async (t) => {
  const db = await fixture(t);
  await violates(
    db.query(`INSERT INTO exercises (user_id, id, category_id) VALUES ($1, $2, $3)`, [
      alice,
      uuid(21),
      otherCategory,
    ]),
    '23503',
  );
  await violates(
    db.query('INSERT INTO workout_exercises VALUES ($1, $2, $3, $4, 0)', [
      bob,
      uuid(22),
      otherWorkout,
      squat,
    ]),
    '23503',
  );
  await violates(
    db.query('INSERT INTO workout_exercises VALUES ($1, $2, $3, $4, 0)', [
      bob,
      uuid(22),
      workout,
      otherExercise,
    ]),
    '23503',
  );
  await violates(
    db.query('INSERT INTO workout_sets VALUES ($1, $2, $3, 0, 5, 8, NULL)', [bob, uuid(23), entry]),
    '23503',
  );
  await db.query("INSERT INTO routines (user_id, id, name) VALUES ($1, $2, 'A')", [bob, uuid(24)]);
  await violates(
    db.query('INSERT INTO routine_exercises VALUES ($1, $2, $3, 0)', [bob, uuid(24), squat]),
    '23503',
  );
});

test('renames and archive preserve workout history and reserve names and catalog IDs', async (t) => {
  const db = await fixture(t);
  await db.query(
    'UPDATE exercise_names SET is_primary = false WHERE user_id = $1 AND exercise_id = $2',
    [alice, squat],
  );
  await db.query(
    "INSERT INTO exercise_names (user_id, exercise_id, name, is_primary) VALUES ($1, $2, 'Low-Bar Squat', true)",
    [alice, squat],
  );
  await db.query('UPDATE exercises SET archived_at = now() WHERE user_id = $1 AND id = $2', [
    alice,
    squat,
  ]);
  await violates(
    db.query(
      `INSERT INTO exercises (user_id, id, category_id, catalog_id) VALUES ($1, $2, $3, 'barbell-squat')`,
      [alice, uuid(25), legs],
    ),
    '23505',
  );
  await db.query('INSERT INTO exercises (user_id, id, category_id) VALUES ($1, $2, $3)', [
    alice,
    uuid(25),
    legs,
  ]);
  await violates(
    db.query(
      "INSERT INTO exercise_names (user_id, exercise_id, name, is_primary) VALUES ($1, $2, ' barbell squat ', true)",
      [alice, uuid(25)],
    ),
    '23505',
  );
  const { rows } = await db.query(
    `SELECT n.name, s.weight_kg, s.comment
    FROM workout_sets s
    JOIN workout_exercises w ON (s.user_id, s.workout_exercise_id) = (w.user_id, w.id)
    JOIN exercise_names n ON (w.user_id, w.exercise_id) = (n.user_id, n.exercise_id) AND n.is_primary
    WHERE s.user_id = $1`,
    [alice],
  );
  assert.deepEqual(rows, [{ name: 'Low-Bar Squat', weight_kg: '62.125', comment: 'Keep this' }]);
});

test('one active workout per user per date, with a retained deletion marker', async (t) => {
  const db = await fixture(t);
  const insert = () =>
    db.query(
      "INSERT INTO workouts (user_id, id, training_date, status) VALUES ($1, $2, '2026-04-04', 'draft')",
      [alice, uuid(26)],
    );
  await violates(insert(), '23505');
  await db.query(
    'UPDATE workouts SET deleted_at = now(), revision = revision + 1 WHERE user_id = $1 AND id = $2',
    [alice, workout],
  );
  await insert();
  await violates(
    db.query('UPDATE workouts SET deleted_at = NULL WHERE user_id = $1 AND id = $2', [
      alice,
      workout,
    ]),
    '23505',
  );
  assert.equal(
    (
      await db.query('SELECT id FROM workouts WHERE user_id = $1 AND deleted_at IS NOT NULL', [
        alice,
      ])
    ).rows[0].id,
    workout,
  );
});

test('sets reject nonfinite/negative weight, invalid reps, and duplicate positions', async (t) => {
  const db = await fixture(t);
  const insert = (weight, reps, position) =>
    db.query('INSERT INTO workout_sets VALUES ($1, $2, $3, $4, $5, $6, NULL)', [
      alice,
      uuid(27),
      entry,
      position,
      weight,
      reps,
    ]);
  for (const weight of ['NaN', 'Infinity', '-Infinity', '-0.01'])
    await violates(insert(weight, 8, 1), '23514');
  await violates(insert('5', -1, 1), '23514');
  await violates(insert('5', '1.5', 1), '22P02');
  await violates(insert('5', 8, 0), '23505');
  await insert('0', 8, 1);
});

test('sync feed sequences and mutation deduplication are scoped to the account', async (t) => {
  const db = await fixture(t);
  const mutation = uuid(28);
  const insert = (owner, sequence, entity) =>
    db.query("INSERT INTO sync_changes VALUES ($1, $2, $3, 'workout', $4, 1, 'upsert')", [
      owner,
      sequence,
      mutation,
      entity,
    ]);
  await insert(alice, 1, workout);
  await violates(insert(alice, 2, workout), '23505');
  await insert(bob, 1, otherWorkout);
  await db.query(
    `INSERT INTO sync_conflicts (user_id, id, mutation_id, entity_type, entity_id, base_revision, server_revision, server_version, incoming_version)
    VALUES ($1, $2, $3, 'workout', $4, 1, 2, '{"deleted":true}', '{"note":"Offline edit"}')`,
    [alice, uuid(29), uuid(30), workout],
  );
  const { rows } = await db.query(
    'SELECT server_version, incoming_version FROM sync_conflicts WHERE user_id = $1 AND resolved_at IS NULL',
    [alice],
  );
  assert.deepEqual(rows, [
    { server_version: { deleted: true }, incoming_version: { note: 'Offline edit' } },
  ]);
});
