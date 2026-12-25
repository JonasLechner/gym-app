# LiftNotes backend (local development)

This backend is not deployed. It provides Google sign-in, sessions, account snapshots, and workout
and exercise sync endpoints. The local-only workout store does not use this API.

## Browser sync preview

For local testing only, set `EXPO_PUBLIC_ACCOUNT_SYNC_PREVIEW=1` when building or starting Expo and
serve the frontend and `/api` from the same origin. On web, open **More → Account sync preview** to
inspect and resolve conflicts and upload the account-scoped IndexedDB queue. After loading online,
you can queue draft or finished workouts with sets and notes, or rename, archive, and restore
exercises while the preview is offline. After one online load, the preview can reopen the cached
workspace in the same browser tab if the browser reports it is offline and the session request
fails. The cache is not proof of sign-in. Reconnect and use **Refresh** before uploading or
resolving conflicts. The IndexedDB queue is separate and survives closing the tab. Normal workout
and exercise screens still use local storage. Preview sign-out requires an empty queue and clears
the current tab’s cached snapshot. Other open preview tabs clear their view, and older cached
snapshots are rejected when reopened. Export/discard of pending edits is still pending. Leave the
flag unset on both deployed builds.

## Run the tests

From `server/`, run `npm ci` and then `npm test`. The tests use embedded PostgreSQL and a stub
Google provider for HTTP integration. They do not require a Google account or touch production data.

## Run with local PostgreSQL

Apply the SQL files in `db/migrations/` in filename order to an empty development database. Use a
migration owner to apply schema changes. The application role needs separate, explicit grants for
the tables and the starter-library function; the function is not granted to `PUBLIC`.

Configure these environment variables outside the repository:

| Variable               | Example or purpose                                                            |
| ---------------------- | ----------------------------------------------------------------------------- |
| `APP_ORIGIN`           | `http://localhost:3000` for local tests; an exact HTTPS origin for production |
| `DATABASE_URL`         | Private PostgreSQL connection string                                          |
| `GOOGLE_CLIENT_ID`     | Google OAuth web client ID                                                    |
| `GOOGLE_CLIENT_SECRET` | Google OAuth web client secret; server only                                   |
| `HOST`, `PORT`         | Optional bind address and port; defaults to `127.0.0.1:3000`                  |

Register the exact `${APP_ORIGIN}/api/auth/google/callback` redirect with Google. Start with
`npm start`. The API does not serve the PWA itself; for a combined deployment, the frontend and
`/api` must use the same origin. Do not allow the reverse proxy or service worker to cache API
responses or log OAuth callback query strings. Confirm that Google's configuration accepts the
intended Hostinger hostname before scheduling production rollout.

## Endpoints

- `GET /api/auth/google/start` starts Google authorization. The callback validates the provider
  identity and establishes a LiftNotes session. Existing accounts are found only by Google subject,
  not email.
- `GET /api/auth/session` returns the signed-in account ID and email or `401`.
- `POST /api/auth/sign-out` requires an exact same-origin header and revokes the current server
  session.
- `GET /api/sync/snapshot` returns only the account's data, plus a cursor. It is an initial full
  snapshot, not an incremental feed. Training dates, revisions, set weights, and reps are
  represented as strings to preserve the database values.
- `POST /api/sync/workouts` accepts `mutation_id`, `workout_id`, `base_revision`, `operation`
  (`upsert` or `delete`), and a `workout` for upserts. Use revision `"0"` for a new workout. A
  workout has `training_date`, `status`, optional `note`, and ordered `exercises`; each entry has
  `id`, `exercise_id`, and ordered `sets` with `id`, `weight_kg`, `reps`, and optional `comment`.
  Reuse the same mutation ID and payload when retrying. An `applied` result includes the new
  revision and cursor; a `conflict` result includes a conflict ID.
- `GET /api/sync/workout-conflicts` returns open conflicts, the original competing versions, and the
  current server version and revision. `POST /api/sync/workout-conflicts/:id/resolve` takes a new
  `mutation_id`, that `expected_revision`, and `choice` (`server` or `incoming`). A stale choice
  returns `409` and leaves the conflict intact. For two separately created workouts on the same
  date, the server keeps its workout ID and returns `submitted_workout_id` so clients can remap
  queued references. Moving an existing workout onto a different occupied date is rejected without
  replacing either workout.
- `POST /api/sync/exercises` accepts `mutation_id`, `exercise_id`, `base_revision`, and `exercise`
  with `name`, `category_id`, `archived`, and optional `catalog_id` (null for custom exercises).
  Catalog identity cannot change on an existing exercise. Rename and archive retain the same
  exercise ID; former names remain reserved. A name already held by a different exercise returns
  `409` without merging them.
- `GET /api/sync/exercise-conflicts` and `POST /api/sync/exercise-conflicts/:id/resolve` use the
  same conflict and resolution format as workouts, with exercise versions instead of workout
  versions. An archive is a versioned edit, not a deletion.
- Sync write endpoints require a valid session and the exact `APP_ORIGIN` request header. Mutation
  IDs are unique per account across both kinds of writes.
