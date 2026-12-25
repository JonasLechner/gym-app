import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const files = ['001_accounts_and_workouts.sql', '002_starter_catalog.sql'];
const migrations = await Promise.all(
  files.map((file) => readFile(new URL(`./migrations/${file}`, import.meta.url), 'utf8')),
);
const alice = '00000000-0000-4000-8000-000000000001';
const bob = '00000000-0000-4000-8000-000000000002';
const provision = async (db, user) =>
  (await db.query('SELECT reconcile_starter_library($1) AS added', [user])).rows[0].added;

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  for (const migration of migrations) await db.exec(migration);
  await db.exec('SET search_path TO liftnotes, pg_catalog');
  await db.query(
    `INSERT INTO users (id, email, email_verified_at)
    VALUES ($1, 'alice@example.test', now()), ($2, 'bob@example.test', now())`,
    [alice, bob],
  );
  return db;
}

test('catalog matches the existing defaults plus the seven approved additions', async (t) => {
  const db = await fixture(t);
  const source = await readFile(new URL('../../src/appData.ts', import.meta.url), 'utf8');
  const defaults = source.split('const DEFAULT_EXERCISES:')[1].split('];')[0];
  const existing = [...defaults.matchAll(/\['([^']+)', '([^']+)'\]/g)].map(([, name, category]) => [
    name,
    category.toLowerCase(),
  ]);
  assert.ok(existing.length > 50);
  const additions = [
    ['Front Squat', 'legs'],
    ['Bulgarian Split Squat', 'legs'],
    ['Dumbbell Romanian Deadlift', 'legs'],
    ['Barbell Hip Thrust', 'legs'],
    ['Barbell Row', 'back'],
    ['Push-Up', 'chest'],
    ['Chin-Up', 'back'],
  ];
  const { rows } = await db.query('SELECT name, category_key FROM exercise_catalog');
  assert.deepEqual(
    rows.map(({ name, category_key }) => [name, category_key]).sort(),
    [...existing, ...additions].sort(),
  );
});

test('first reconciliation seeds separate libraries, publishes a contiguous feed, and is idempotent', async (t) => {
  const db = await fixture(t);
  const added = await provision(db, alice);
  assert.ok(added > 50);
  assert.equal(await provision(db, alice), 0);
  assert.equal(await provision(db, bob), added);
  const { rows } = await db.query(
    'SELECT sequence, entity_type FROM sync_changes WHERE user_id = $1 ORDER BY sequence',
    [alice],
  );
  assert.deepEqual(
    rows.map(({ sequence }) => Number(sequence)),
    Array.from({ length: added + 11 }, (_, i) => i + 1),
  );
  assert.equal(rows[0].entity_type, 'settings');
  assert.equal(
    Number(
      (await db.query('SELECT sync_sequence FROM users WHERE id = $1', [alice])).rows[0]
        .sync_sequence,
    ),
    rows.length,
  );
  assert.equal((await db.query('SELECT * FROM user_settings')).rows.length, 2);
  const copies = (await db.query("SELECT id FROM exercises WHERE catalog_id = 'barbell-squat'"))
    .rows;
  assert.equal(copies.length, 2);
  assert.notEqual(copies[0].id, copies[1].id);
  assert.deepEqual((await db.query('SELECT * FROM workouts')).rows, []);
});

test('later catalog entries sync without reviving archives or duplicating a private name', async (t) => {
  const db = await fixture(t);
  await provision(db, alice);
  await provision(db, bob);
  const {
    rows: [squat],
  } = await db.query(
    "SELECT id FROM exercises WHERE user_id = $1 AND catalog_id = 'barbell-squat'",
    [alice],
  );
  await db.query(
    'UPDATE exercise_names SET is_primary = false WHERE user_id = $1 AND exercise_id = $2',
    [alice, squat.id],
  );
  await db.query(
    "INSERT INTO exercise_names (user_id, exercise_id, name, is_primary) VALUES ($1, $2, 'Low-Bar Squat', true)",
    [alice, squat.id],
  );
  await db.query(
    'UPDATE exercises SET archived_at = now(), revision = 2 WHERE user_id = $1 AND id = $2',
    [alice, squat.id],
  );
  const custom = '00000000-0000-4000-8000-000000000003';
  await db.query(
    "INSERT INTO exercises (user_id, id, category_id) SELECT user_id, $2, id FROM exercise_categories WHERE user_id = $1 AND name = 'Back'",
    [alice, custom],
  );
  await db.query(
    "INSERT INTO exercise_names (user_id, exercise_id, name, is_primary) VALUES ($1, $2, '  Machine Row  ', true)",
    [alice, custom],
  );
  await db.exec(
    "INSERT INTO exercise_catalog VALUES ('machine-row', 'Machine Row', 'back'), ('step-up', 'Step-Up', 'legs')",
  );
  assert.equal(await provision(db, alice), 1);
  assert.equal(await provision(db, bob), 2);
  assert.equal(await provision(db, alice), 0);
  const { rows } = await db.query(
    `SELECT e.id, e.catalog_id, e.archived_at IS NOT NULL AS archived, e.revision, n.name
    FROM exercises e JOIN exercise_names n ON (e.user_id, e.id) = (n.user_id, n.exercise_id) AND n.is_primary
    WHERE e.user_id = $1 AND (e.catalog_id IN ('barbell-squat', 'machine-row', 'step-up') OR e.id = $2)
    ORDER BY n.name`,
    [alice, custom],
  );
  assert.deepEqual(
    rows.map(({ catalog_id, name }) => [catalog_id, name]),
    [
      [null, '  Machine Row  '],
      ['barbell-squat', 'Low-Bar Squat'],
      ['step-up', 'Step-Up'],
    ],
  );
  assert.equal(rows[0].id, custom);
  assert.equal(rows[1].id, squat.id);
  assert.equal(rows[1].archived, true);
  assert.equal(Number(rows[1].revision), 2);
});
