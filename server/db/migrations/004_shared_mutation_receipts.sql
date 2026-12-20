BEGIN;
ALTER TABLE liftnotes.workout_mutation_receipts RENAME TO sync_mutation_receipts;
COMMIT;
