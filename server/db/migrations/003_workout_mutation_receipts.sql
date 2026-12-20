BEGIN;
SET LOCAL search_path TO liftnotes, pg_catalog;

-- Keep retry responses without duplicating workout content in the receipt.
CREATE TABLE workout_mutation_receipts (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    mutation_id uuid NOT NULL,
    request_digest bytea NOT NULL,
    response jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object'),
    PRIMARY KEY (user_id, mutation_id)
);

COMMIT;
