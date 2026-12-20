# LiftNotes account-backed PostgreSQL schema (draft)

Approved design; local database foundation only. See [CONTEXT.md](../CONTEXT.md) for agreed product
behavior. Accounts run on Hostinger only; GitHub Pages remains local-only. Google sign-in is v1;
password sign-in is deferred.

## Proposed tables

| Table                 | Key fields                                                                                                                                          | Purpose                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `users`               | `id`, `email`, `email_verified_at`, `created_at`, `sync_sequence`                                                                                   | Stable LiftNotes account ID. Email is not the ownership or login-linking key.                        |
| `auth_identities`     | `user_id`, `provider`, `provider_subject`                                                                                                           | Unique provider/subject pair links the Google identity to an account. No automatic linking by email. |
| `sessions`            | `id`, `user_id`, `token_digest`, `expires_at`, `revoked_at`                                                                                         | Revocable app sessions.                                                                              |
| `user_settings`       | `user_id`, `timer_enabled`, `revision`                                                                                                              | One row per account. Active timer and automatic backup downloads stay local.                         |
| `exercise_categories` | `id`, `user_id`, `name`, `color`, `revision`                                                                                                        | An account's categories, seeded with defaults; custom categories stay private.                       |
| `exercise_catalog`    | `id`, `name`, `category_key`                                                                                                                        | Shared starter definitions with stable IDs.                                                          |
| `exercises`           | `id`, `user_id`, `catalog_id` (nullable), `category_id`, `archived_at`, `revision`                                                                  | Private library. An archived catalog copy still reserves its catalog ID.                             |
| `exercise_names`      | `user_id`, `exercise_id`, `name`, `normalized_name`, `is_primary`                                                                                   | Primary and former names share one uniqueness constraint per account.                                |
| `workouts`            | `id`, `user_id`, `training_date` (`DATE`), `status`, `note`, `revision`, `deleted_at`                                                               | One non-deleted workout per account per date, draft or finished.                                     |
| `workout_exercises`   | `id`, `user_id`, `workout_id`, `exercise_id`, `position`                                                                                            | Ordered entries referencing the user's own exercises.                                                |
| `workout_sets`        | `id`, `user_id`, `workout_exercise_id`, `position`, `weight_kg` (`NUMERIC`), `reps`, `comment`                                                      | Ordered sets, preserving weights, reps, and comments.                                                |
| `routines`            | `id`, `user_id`, `name`, `revision`, `deleted_at`                                                                                                   | Existing named routines, owned by the account.                                                       |
| `routine_exercises`   | `user_id`, `routine_id`, `exercise_id`, `position`                                                                                                  | Ordered references when a routine has exercises.                                                     |
| `sync_changes`        | `user_id`, `sequence`, `mutation_id`, `entity_type`, `entity_id`, `revision`, `operation`                                                           | Account-scoped incremental sync feed and deduplication for accepted pushes.                          |
| `sync_conflicts`      | `id`, `user_id`, `mutation_id`, `entity_type`, `entity_id`, `base_revision`, `server_revision`, `server_version`, `incoming_version`, `resolved_at` | Preserves competing versions (including deletion) for explicit resolution.                           |

`catalog_categories` supplies the shared default category names and colors for `exercise_catalog`.

## Data rules

- Use UUIDs for offline-created entities; map older backup IDs during import while preserving
  references. Training dates are local calendar dates; audit times use `TIMESTAMPTZ`.
- Authorize every private read and mutation from the signed-in account. Composite foreign keys
  enforce that exercises, categories, workouts, entries, sets, and routines can't reference a
  different account's data. PostgreSQL is not exposed directly to browsers or the public internet.
- Enforce one active workout per `(user_id, training_date)` and one personal copy per
  `(user_id, catalog_id)`, including archived copies. Normalize exercise names case-insensitively
  and reserve former names. If a catalog addition collides with an existing library name, do not
  overwrite or add a duplicate; allow adding it manually under a different name.
- V1 sets log nonnegative weights in kilograms and nonnegative integer reps. `0 kg` for bodyweight
  exercises means no added weight; timed and distance-based logging are out of scope.
- Save a workout and its exercise entries and sets atomically, with a single workout revision. A
  finished workout needs at least one set. Renames and archives preserve exercise IDs, so historical
  sets and records stay attached to the same exercise.
- Queue offline writes locally by account with a mutation ID and base revision. Publish changes with
  a transactionally ordered per-account cursor. Use deletion markers so stale devices cannot
  silently resurrect workouts. Keep separate same-day workout creations as a conflict, not a second
  active workout. A resolution must check the latest revision, so it cannot overwrite a newer change
  unseen.
- Imports add workouts to free dates, skip exact duplicates, and use the same conflict UI for
  differing same-day workouts. They do not overwrite existing account data silently.

## Implementation and rollout

- Apply the migrations in `server/db/migrations/` in order: `001_accounts_and_workouts.sql` creates
  the schema and `002_starter_catalog.sql` seeds the existing defaults plus the seven approved
  additions.
- The API should call `liftnotes.reconcile_starter_library` at account creation and before syncing
  its catalog. Use only the authenticated account ID. The function adds missing entries, not updates
  to existing copies, and records the additions in the account's change feed. All sync writers must
  take the same account-row lock before assigning cursors. The function is not granted to `PUBLIC`.
- Run `npm ci` and `npm test` from `server/`. The tests use embedded PostgreSQL (PGlite), not the
  Hostinger service.
- The API still needs to enforce account-scoped reads, the presence of a primary exercise name and
  sets in finished workouts, transactional revision handling, and offline sync. The migration alone
  does not provide those behaviors.
- Production sequence: verify Google sign-in eligibility for the Hostinger URL; provision private
  PostgreSQL with persistent storage, separate migration and restricted application roles, and
  tested backups; apply migrations and seed the catalog; then connect and deploy the API. Keep both
  existing app deployments unchanged until production rollout is approved.
