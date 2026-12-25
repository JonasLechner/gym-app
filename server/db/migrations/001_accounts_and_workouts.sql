BEGIN;

CREATE SCHEMA liftnotes;
SET LOCAL search_path TO liftnotes, pg_catalog;

CREATE TABLE users (
    id uuid PRIMARY KEY,
    email text NOT NULL CHECK (btrim(email) <> ''),
    email_verified_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    sync_sequence bigint NOT NULL DEFAULT 0 CHECK (sync_sequence >= 0)
);

CREATE TABLE auth_identities (
    provider text NOT NULL CHECK (provider = 'google'),
    provider_subject text NOT NULL CHECK (btrim(provider_subject) <> ''),
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (provider, provider_subject),
    UNIQUE (user_id, provider)
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_digest bytea NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CHECK (expires_at > created_at)
);
CREATE INDEX sessions_by_user ON sessions (user_id);

CREATE TABLE user_settings (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    timer_enabled boolean NOT NULL DEFAULT true,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE exercise_categories (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    name text NOT NULL CHECK (btrim(name) <> ''),
    color text NOT NULL CHECK (color ~ '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$'),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX exercise_category_names ON exercise_categories (user_id, lower(btrim(name)));

CREATE TABLE exercise_catalog (
    id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    name text NOT NULL CHECK (btrim(name) <> ''),
    category_key text NOT NULL CHECK (btrim(category_key) <> '')
);
CREATE UNIQUE INDEX exercise_catalog_names ON exercise_catalog (lower(btrim(name)));

CREATE TABLE exercises (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    catalog_id text REFERENCES exercise_catalog (id),
    category_id uuid NOT NULL,
    archived_at timestamptz,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, catalog_id),
    FOREIGN KEY (user_id, category_id) REFERENCES exercise_categories (user_id, id)
);
CREATE INDEX exercises_by_category ON exercises (user_id, category_id);

-- Primary and former names share the same uniqueness namespace. Renames update
-- these rows in the same transaction as the exercise revision.
CREATE TABLE exercise_names (
    user_id uuid NOT NULL,
    exercise_id uuid NOT NULL,
    name text NOT NULL CHECK (btrim(name) <> ''),
    normalized_name text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
    is_primary boolean NOT NULL,
    PRIMARY KEY (user_id, normalized_name),
    FOREIGN KEY (user_id, exercise_id) REFERENCES exercises (user_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX exercise_one_primary_name ON exercise_names (user_id, exercise_id) WHERE is_primary;
CREATE INDEX exercise_names_by_exercise ON exercise_names (user_id, exercise_id);

CREATE TABLE workouts (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    training_date date NOT NULL CHECK (training_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    status text NOT NULL CHECK (status IN ('draft', 'finished')),
    note text,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    deleted_at timestamptz,
    PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX one_active_workout_per_date
    ON workouts (user_id, training_date) WHERE deleted_at IS NULL;

CREATE TABLE workout_exercises (
    user_id uuid NOT NULL,
    id uuid NOT NULL,
    workout_id uuid NOT NULL,
    exercise_id uuid NOT NULL,
    position integer NOT NULL CHECK (position >= 0),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, workout_id, position) DEFERRABLE INITIALLY IMMEDIATE,
    FOREIGN KEY (user_id, workout_id) REFERENCES workouts (user_id, id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, exercise_id) REFERENCES exercises (user_id, id)
);
CREATE INDEX workout_exercises_by_exercise ON workout_exercises (user_id, exercise_id);

CREATE TABLE workout_sets (
    user_id uuid NOT NULL,
    id uuid NOT NULL,
    workout_exercise_id uuid NOT NULL,
    position integer NOT NULL CHECK (position >= 0),
    weight_kg numeric NOT NULL CHECK (weight_kg >= 0 AND weight_kg < 'Infinity'::numeric),
    reps bigint NOT NULL CHECK (reps BETWEEN 0 AND 9007199254740991),
    comment text,
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, workout_exercise_id, position) DEFERRABLE INITIALLY IMMEDIATE,
    FOREIGN KEY (user_id, workout_exercise_id) REFERENCES workout_exercises (user_id, id) ON DELETE CASCADE
);

CREATE TABLE routines (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    name text NOT NULL CHECK (btrim(name) <> ''),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    deleted_at timestamptz,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE routine_exercises (
    user_id uuid NOT NULL,
    routine_id uuid NOT NULL,
    exercise_id uuid NOT NULL,
    position integer NOT NULL CHECK (position >= 0),
    UNIQUE (user_id, routine_id, position) DEFERRABLE INITIALLY IMMEDIATE,
    FOREIGN KEY (user_id, routine_id) REFERENCES routines (user_id, id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, exercise_id) REFERENCES exercises (user_id, id)
);
CREATE INDEX routine_exercises_by_exercise ON routine_exercises (user_id, exercise_id);

CREATE TABLE sync_changes (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    sequence bigint NOT NULL CHECK (sequence > 0),
    mutation_id uuid NOT NULL,
    entity_type text NOT NULL CHECK (entity_type IN ('settings', 'category', 'exercise', 'workout', 'routine')),
    entity_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision > 0),
    operation text NOT NULL CHECK (operation IN ('upsert', 'delete')),
    PRIMARY KEY (user_id, sequence),
    UNIQUE (user_id, mutation_id)
);

CREATE TABLE sync_conflicts (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    mutation_id uuid NOT NULL,
    entity_type text NOT NULL CHECK (entity_type IN ('settings', 'category', 'exercise', 'workout', 'routine')),
    entity_id uuid NOT NULL,
    base_revision bigint NOT NULL CHECK (base_revision >= 0),
    server_revision bigint NOT NULL CHECK (server_revision > 0),
    server_version jsonb NOT NULL CHECK (jsonb_typeof(server_version) = 'object'),
    incoming_version jsonb NOT NULL CHECK (jsonb_typeof(incoming_version) = 'object'),
    resolved_at timestamptz,
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, mutation_id)
);
CREATE INDEX open_sync_conflicts ON sync_conflicts (user_id) WHERE resolved_at IS NULL;

COMMIT;
