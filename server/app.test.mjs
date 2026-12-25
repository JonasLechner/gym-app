import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from './app.mjs';
import { createGoogleSignIn } from './google.mjs';

const origin = 'https://workouts.example.test';
const migrations = await Promise.all(
  [
    '001_accounts_and_workouts.sql',
    '002_starter_catalog.sql',
    '003_workout_mutation_receipts.sql',
    '004_shared_mutation_receipts.sql',
  ].map((file) => readFile(new URL(`./db/migrations/${file}`, import.meta.url), 'utf8')),
);

test('Google authorization URL requests only identity scopes and includes PKCE, state and nonce', async () => {
  const google = createGoogleSignIn({
    clientId: 'test-client',
    clientSecret: 'test-secret',
    redirectUri: `${origin}/api/auth/google/callback`,
  });
  const { url, codeVerifier } = await google.begin({ state: 'test-state', nonce: 'test-nonce' });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://accounts.google.com');
  assert.equal(parsed.searchParams.get('redirect_uri'), `${origin}/api/auth/google/callback`);
  assert.equal(parsed.searchParams.get('state'), 'test-state');
  assert.equal(parsed.searchParams.get('nonce'), 'test-nonce');
  assert.equal(parsed.searchParams.get('scope'), 'openid email');
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(parsed.searchParams.get('code_challenge'));
  assert.match(codeVerifier, /^[A-Za-z0-9._~-]{43,128}$/);
  assert.equal(parsed.searchParams.has('client_secret'), false);
});

test('sign-in, isolated snapshots and logout over HTTP with a stub Google provider', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  for (const migration of migrations) await db.exec(migration);
  const pending = new Map();
  let verifications = 0;
  const google = {
    async begin({ state, nonce }) {
      const codeVerifier = 'a'.repeat(43);
      pending.set(nonce, codeVerifier);
      return { url: `https://accounts.google.com/?state=${state}`, codeVerifier };
    },
    async verify({ code, codeVerifier, nonce }) {
      verifications++;
      if (!pending.has(nonce) || pending.get(nonce) !== codeVerifier || code === 'rejected')
        throw new Error('Rejected test identity');
      pending.delete(nonce);
      return { subject: code, email: 'same@example.test' };
    },
  };
  const server = createApp({ origin, db, google }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const get = (path, cookie) =>
    fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const config = async () => {
    const response = await get('/auth/google/start');
    assert.equal(response.status, 302);
    const header = response.headers.getSetCookie()[0];
    assert.match(header, /^__Host-liftnotes_oauth=.*; Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
    return {
      state: new URL(response.headers.get('location')).searchParams.get('state'),
      cookie: header.split(';')[0],
    };
  };
  const callback = ({ state, cookie }, code, oldSession) =>
    get(
      `/auth/google/callback?state=${state}&code=${code}`,
      oldSession ? `${cookie}; ${oldSession}` : cookie,
    );
  const login = async (code, oldSession) => {
    const response = await callback(await config(), code, oldSession);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/');
    const header = response.headers
      .getSetCookie()
      .find((item) => item.startsWith('__Host-liftnotes_session='));
    assert.match(header, /; Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
    return header.split(';')[0];
  };
  assert.equal((await get('/sync/snapshot')).status, 401);
  const attempt = await config();
  assert.equal((await callback({ ...attempt, state: 'wrong' }, 'alice')).status, 400);
  assert.equal((await callback({ ...attempt, cookie: undefined }, 'alice')).status, 400);
  const stale = `${attempt.cookie.slice(0, attempt.cookie.lastIndexOf('%3A') + 3)}0`;
  assert.equal((await callback({ ...attempt, cookie: stale }, 'alice')).status, 400);
  assert.equal(verifications, 0);
  assert.equal((await callback(await config(), 'rejected')).status, 401);

  const first = await login('alice');
  const alice = await (await get('/auth/session', first)).json();
  const second = await login('alice', first);
  assert.notEqual(first, second);
  assert.equal((await get('/auth/session', first)).status, 401);
  assert.equal((await (await get('/auth/session', second)).json()).id, alice.id);
  const bobSession = await login('bob');
  const bob = await (await get('/auth/session', bobSession)).json();
  assert.notEqual(bob.id, alice.id);
  const wrongAccount = await fetch(`${base}/sync/snapshot`, {
    headers: { cookie: bobSession, 'x-liftnotes-account': alice.id },
  });
  assert.equal(wrongAccount.status, 403);
  const aliceSnapshot = await get(`/sync/snapshot?user_id=${bob.id}`, second);
  assert.equal(aliceSnapshot.headers.get('cache-control'), 'no-store');
  const aliceData = await aliceSnapshot.json();
  const bobData = await (await get('/sync/snapshot', bobSession)).json();
  assert.equal(aliceData.exercises.length, 64);
  assert.notEqual(
    aliceData.exercises.find((e) => e.catalog_id === 'barbell-squat').id,
    bobData.exercises.find((e) => e.catalog_id === 'barbell-squat').id,
  );
  await db.query(
    `INSERT INTO liftnotes.workouts (user_id, id, training_date, status, note)
    VALUES ($1, gen_random_uuid(), '2026-03-15', 'draft', 'Only visible to Alice')`,
    [alice.id],
  );
  assert.equal(
    (await (await get('/sync/snapshot', second)).json()).workouts[0].note,
    'Only visible to Alice',
  );
  assert.deepEqual(
    (await (await get(`/sync/snapshot?user_id=${alice.id}`, bobSession)).json()).workouts,
    [],
  );
  const post = (path, body, cookie = second, requestOrigin = origin) =>
    fetch(base + path, {
      method: 'POST',
      headers: { origin: requestOrigin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const push = '/sync/workouts';
  const conflicts = '/sync/workout-conflicts';
  const exerciseId = aliceData.exercises[0].id;
  const entryId = randomUUID();
  const setId = randomUUID();
  const initial = {
    mutation_id: randomUUID(),
    workout_id: randomUUID(),
    base_revision: '0',
    operation: 'upsert',
    workout: {
      training_date: '2026-03-16',
      status: 'finished',
      note: 'First device',
      exercises: [
        {
          id: entryId,
          exercise_id: exerciseId,
          sets: [{ id: setId, weight_kg: '62.125', reps: '8', comment: 'Set note' }],
        },
      ],
    },
  };
  assert.equal((await post(push, initial, second, 'https://other.example.test')).status, 403);
  assert.equal((await post(push, initial, '')).status, 401);
  assert.equal((await post(push, initial, bobSession)).status, 422);
  assert.equal(
    (await post(push, { ...initial, workout: { ...initial.workout, exercises: [] } })).status,
    400,
  );
  const firstWrite = await post(push, initial);
  assert.equal(firstWrite.status, 200);
  const committed = await firstWrite.json();
  assert.equal(committed.revision, '1');
  assert.deepEqual(await (await post(push, initial)).json(), committed);
  assert.equal(
    (await post(push, { ...initial, workout: { ...initial.workout, note: 'Changed retry' } }))
      .status,
    409,
  );
  assert.equal((await (await get('/sync/snapshot', second)).json()).sets[0].weight_kg, '62.125');

  const duplicate = { ...initial, mutation_id: randomUUID(), workout_id: randomUUID() };
  const collision = await (await post(push, duplicate)).json();
  assert.equal(collision.result, 'conflict');
  assert.equal(collision.workout_id, initial.workout_id);
  const collisionChoice = { mutation_id: randomUUID(), expected_revision: '1', choice: 'incoming' };
  const collisionResolved = await (
    await post(`${conflicts}/${collision.conflict_id}/resolve`, collisionChoice)
  ).json();
  assert.equal(collisionResolved.submitted_workout_id, duplicate.workout_id);
  assert.equal(collisionResolved.workout_id, initial.workout_id);
  assert.equal(collisionResolved.revision, '2');

  const deletion = {
    mutation_id: randomUUID(),
    workout_id: initial.workout_id,
    base_revision: '2',
    operation: 'delete',
  };
  assert.equal((await (await post(push, deletion)).json()).revision, '3');
  assert.equal((await (await get('/sync/snapshot', second)).json()).sets.length, 0);
  const offline = {
    ...initial,
    mutation_id: randomUUID(),
    base_revision: '2',
    workout: { ...initial.workout, note: 'Offline edit' },
  };
  const pendingEdit = await (await post(push, offline)).json();
  assert.equal(pendingEdit.result, 'conflict');
  assert.deepEqual(await (await post(push, offline)).json(), pendingEdit);
  assert.deepEqual(await (await get(conflicts, bobSession)).json(), []);
  const [detail] = await (await get(conflicts, second)).json();
  assert.equal(detail.server_version.operation, 'delete');
  assert.equal(detail.incoming_version.workout.note, 'Offline edit');
  const choose = { mutation_id: randomUUID(), expected_revision: '3', choice: 'incoming' };
  const resolvePath = `${conflicts}/${pendingEdit.conflict_id}/resolve`;
  assert.equal((await post(resolvePath, choose, bobSession)).status, 404);
  const anotherDelete = { ...deletion, mutation_id: randomUUID(), base_revision: '3' };
  assert.equal((await (await post(push, anotherDelete)).json()).revision, '4');
  assert.equal((await post(resolvePath, choose)).status, 409);
  const [updated] = await (await get(conflicts, second)).json();
  assert.equal(updated.current_revision, '4');
  const resolution = { ...choose, expected_revision: updated.current_revision };
  const restored = await (await post(resolvePath, resolution)).json();
  assert.equal(restored.revision, '5');
  assert.deepEqual(await (await post(resolvePath, resolution)).json(), restored);
  assert.deepEqual(await (await get(conflicts, second)).json(), []);
  assert.equal(
    (await (await get('/sync/snapshot', second)).json()).workouts[0].note,
    'Offline edit',
  );

  const invalidOtherDate = {
    ...duplicate,
    mutation_id: randomUUID(),
    workout: { ...duplicate.workout, training_date: '2026-03-17' },
  };
  assert.equal((await post(push, invalidOtherDate)).status, 409);
  assert.equal((await (await get('/sync/snapshot', second)).json()).workouts.length, 2);
  const exercisePath = '/sync/exercises';
  const exerciseConflicts = '/sync/exercise-conflicts';
  const libraryExercise = aliceData.exercises.find((e) => e.id === exerciseId);
  const categoryId = aliceData.categories[0].id;
  const custom = {
    mutation_id: randomUUID(),
    exercise_id: randomUUID(),
    base_revision: '0',
    exercise: { name: 'Private row', category_id: categoryId, archived: false },
  };
  assert.equal((await post(exercisePath, custom, bobSession)).status, 422);
  assert.equal(
    (await post(exercisePath, { ...custom, mutation_id: initial.mutation_id })).status,
    409,
  );
  const created = await (await post(exercisePath, custom)).json();
  assert.equal(created.revision, '1');
  assert.deepEqual(await (await post(exercisePath, custom)).json(), created);
  assert.ok(
    !(await (await get('/sync/snapshot', bobSession)).json()).exercises.some(
      (e) => e.id === custom.exercise_id,
    ),
  );

  const edit = {
    mutation_id: randomUUID(),
    exercise_id: exerciseId,
    base_revision: '1',
    exercise: {
      name: 'Renamed for Alice',
      category_id: libraryExercise.category_id,
      catalog_id: libraryExercise.catalog_id,
      archived: false,
    },
  };
  assert.equal((await (await post(exercisePath, edit)).json()).revision, '2');
  const archive = {
    ...edit,
    mutation_id: randomUUID(),
    exercise: { ...edit.exercise, name: libraryExercise.name, archived: true },
  };
  const exerciseConflict = await (await post(exercisePath, archive)).json();
  assert.equal(exerciseConflict.result, 'conflict');
  const [exerciseDetail] = await (await get(exerciseConflicts, second)).json();
  assert.equal(exerciseDetail.current_version.exercise.name, 'Renamed for Alice');
  assert.equal(exerciseDetail.incoming_version.exercise.archived, true);
  assert.deepEqual(await (await get(exerciseConflicts, bobSession)).json(), []);
  const exerciseResolve = `${exerciseConflicts}/${exerciseConflict.conflict_id}/resolve`;
  const acceptArchive = { mutation_id: randomUUID(), expected_revision: '2', choice: 'incoming' };
  assert.equal((await post(exerciseResolve, acceptArchive, bobSession)).status, 404);
  assert.equal(
    (await post(exerciseResolve, { ...acceptArchive, expected_revision: '1' })).status,
    409,
  );
  assert.equal((await (await post(exerciseResolve, acceptArchive)).json()).revision, '3');
  assert.deepEqual(await (await get(exerciseConflicts, second)).json(), []);
  const afterArchive = await (await get('/sync/snapshot', second)).json();
  const archived = afterArchive.exercises.find((e) => e.id === exerciseId);
  assert.ok(archived.archived_at);
  assert.equal(archived.name, libraryExercise.name);
  assert.deepEqual(archived.aliases, ['Renamed for Alice']);
  assert.equal(afterArchive.workoutExercises[0].exercise_id, exerciseId);
  assert.equal(
    (
      await post(exercisePath, {
        ...custom,
        mutation_id: randomUUID(),
        exercise_id: randomUUID(),
        exercise: { ...custom.exercise, name: ' renamed for alice ' },
      })
    ).status,
    409,
  );
  const restore = {
    ...archive,
    mutation_id: randomUUID(),
    base_revision: '3',
    exercise: { ...archive.exercise, archived: false },
  };
  assert.equal((await (await post(exercisePath, restore)).json()).revision, '4');
  const afterRestore = await (await get('/sync/snapshot', second)).json();
  assert.equal(afterRestore.exercises.find((e) => e.id === exerciseId).archived_at, null);
  assert.equal(afterRestore.exercises.length, 65);
  const signOut = (requestOrigin) =>
    fetch(base + '/auth/sign-out', {
      method: 'POST',
      headers: { origin: requestOrigin, cookie: second },
    });
  assert.equal((await signOut('https://other.example.test')).status, 403);
  assert.equal((await get('/auth/session', second)).status, 200);
  assert.equal((await signOut(origin)).status, 204);
  assert.equal((await get('/auth/session', second)).status, 401);
  assert.equal((await get('/auth/session', bobSession)).status, 200);
});
