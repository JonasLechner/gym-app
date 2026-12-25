BEGIN;
SET LOCAL search_path TO liftnotes, pg_catalog;

CREATE TABLE catalog_categories (
    key text PRIMARY KEY,
    name text NOT NULL UNIQUE,
    color text NOT NULL
);
INSERT INTO catalog_categories VALUES
    ('chest', 'Chest', '#ff5a65'),
    ('back', 'Back', '#2f8cff'),
    ('legs', 'Legs', '#42d392'),
    ('calves', 'Calves', '#7ed957'),
    ('shoulders', 'Shoulders', '#f4b942'),
    ('biceps', 'Biceps', '#b779ff'),
    ('triceps', 'Triceps', '#ff8a4c'),
    ('abs', 'Abs', '#31d5c8'),
    ('forearms', 'Forearms', '#c08b5c'),
    ('cardio', 'Cardio', '#ff69b4');
ALTER TABLE exercise_catalog ADD FOREIGN KEY (category_key) REFERENCES catalog_categories (key);

-- Keep IDs stable even if the display names change in later releases.
INSERT INTO exercise_catalog VALUES
    ('barbell-squat', 'Barbell Squat', 'legs'),
    ('behind-back-cable-lat-raise-2-arms', 'Behind Back Cable Lat Raise 2 Arms', 'shoulders'),
    ('cable-crunch', 'Cable Crunch', 'abs'),
    ('cable-curl', 'Cable Curl', 'biceps'),
    ('cable-curl-unilateral', 'Cable Curl Unilateral', 'biceps'),
    ('cable-face-pull', 'Cable Face Pull', 'shoulders'),
    ('cable-fly', 'Cable Fly', 'chest'),
    ('cable-overhead-triceps-extension', 'Cable Overhead Triceps Extension', 'triceps'),
    ('deadlift', 'Deadlift', 'back'),
    ('dumbbell-hammer-curl', 'Dumbbell Hammer Curl', 'biceps'),
    ('dumbbell-preacher-curl', 'Dumbbell Preacher Curl', 'biceps'),
    ('dumbell-preacher-hammer-curl', 'Dumbell Preacher Hammer Curl', 'biceps'),
    ('ez-bar-preacher-curl', 'EZ-Bar Preacher Curl', 'biceps'),
    ('flat-barbell-bench-press', 'Flat Barbell Bench Press', 'chest'),
    ('flat-bench-pause-reps', 'Flat Bench Pause Reps', 'chest'),
    ('flat-dumbbell-bench-press', 'Flat Dumbbell Bench Press', 'chest'),
    ('hanging-leg-raise', 'Hanging Leg Raise', 'abs'),
    ('high-row-unilat', 'High Row Unilat', 'back'),
    ('hyper-extension', 'Hyper Extension', 'back'),
    ('incline-barbell-bench-press', 'Incline Barbell Bench Press', 'chest'),
    ('incline-dumbbell-bench-press', 'Incline Dumbbell Bench Press', 'chest'),
    ('lat-pulldown', 'Lat Pulldown', 'back'),
    ('lat-pulldown-close-grip', 'Lat Pulldown Close Grip', 'back'),
    ('lat-pulldown-machine', 'Lat Pulldown Machine', 'back'),
    ('lateral-dumbbell-raise', 'Lateral Dumbbell Raise', 'shoulders'),
    ('lateral-machine-raise', 'Lateral Machine Raise', 'shoulders'),
    ('leg-curl-machine', 'Leg Curl Machine', 'legs'),
    ('leg-extension-machine', 'Leg Extension Machine', 'legs'),
    ('leg-press', 'Leg Press', 'legs'),
    ('low-row', 'Low Row', 'back'),
    ('lying-leg-curl-machine', 'Lying Leg Curl Machine', 'legs'),
    ('machine-dip', 'Machine Dip', 'triceps'),
    ('machine-squat', 'Machine Squat', 'legs'),
    ('preacher-hammer-curl', 'Preacher Hammer Curl', 'biceps'),
    ('pull-up', 'Pull Up', 'back'),
    ('pullover', 'Pullover', 'back'),
    ('pullover-machine', 'Pullover Machine', 'back'),
    ('reverse-fly-unilateral', 'Reverse Fly Unilateral', 'shoulders'),
    ('reverse-lat-pulldown', 'Reverse Lat Pulldown', 'back'),
    ('romanian-deadlift', 'Romanian Deadlift', 'legs'),
    ('rope-push-down', 'Rope Push Down', 'triceps'),
    ('seated-cable-row', 'Seated Cable Row', 'back'),
    ('seated-cable-row-unilateral', 'Seated Cable Row Unilateral', 'back'),
    ('seated-dumbbell-lateral-raise', 'Seated Dumbbell Lateral Raise', 'shoulders'),
    ('seated-dumbbell-press', 'Seated Dumbbell Press', 'shoulders'),
    ('seated-dumbell-curl', 'Seated Dumbell Curl', 'biceps'),
    ('seated-hammer-curl', 'Seated Hammer Curl', 'biceps'),
    ('seated-incline-dumbbell-curl', 'Seated Incline Dumbbell Curl', 'biceps'),
    ('seated-machine-curl', 'Seated Machine Curl', 'biceps'),
    ('seated-machine-fly', 'Seated Machine Fly', 'chest'),
    ('seated-row-machine', 'Seated Row Machine', 'back'),
    ('seated-shoulder-press', 'Seated Shoulder Press', 'shoulders'),
    ('seated-smith-machine-press', 'Seated Smith Machine Press', 'shoulders'),
    ('standing-calf-raise-machine', 'Standing Calf Raise Machine', 'calves'),
    ('t-bar-row', 'T-Bar Row', 'back'),
    ('triceps-kickbacks', 'Triceps Kickbacks', 'triceps'),
    ('unilateral-triceps-extension', 'Unilateral Triceps Extension', 'triceps'),
    ('front-squat', 'Front Squat', 'legs'),
    ('bulgarian-split-squat', 'Bulgarian Split Squat', 'legs'),
    ('dumbbell-romanian-deadlift', 'Dumbbell Romanian Deadlift', 'legs'),
    ('barbell-hip-thrust', 'Barbell Hip Thrust', 'legs'),
    ('barbell-row', 'Barbell Row', 'back'),
    ('push-up', 'Push-Up', 'chest'),
    ('chin-up', 'Chin-Up', 'back');

-- Call only from trusted server code with the authenticated account ID.
-- All sync writers must use the same users-row lock when assigning cursors.
CREATE FUNCTION reconcile_starter_library(account_id uuid) RETURNS integer
LANGUAGE plpgsql
SET search_path TO pg_catalog, liftnotes, pg_temp
AS $$
DECLARE
    cursor_value bigint;
    category_row record;
    exercise_row record;
    entity uuid;
    added_exercises integer := 0;
BEGIN
    SELECT sync_sequence INTO STRICT cursor_value FROM users WHERE id = account_id FOR UPDATE;

    INSERT INTO user_settings (user_id) VALUES (account_id) ON CONFLICT DO NOTHING;
    IF FOUND THEN
        cursor_value := cursor_value + 1;
        INSERT INTO sync_changes VALUES (account_id, cursor_value, gen_random_uuid(), 'settings', account_id, 1, 'upsert');
    END IF;

    FOR category_row IN SELECT * FROM catalog_categories ORDER BY key LOOP
        INSERT INTO exercise_categories (user_id, id, name, color)
        VALUES (account_id, gen_random_uuid(), category_row.name, category_row.color)
        ON CONFLICT (user_id, lower(btrim(name))) DO NOTHING
        RETURNING id INTO entity;
        IF FOUND THEN
            cursor_value := cursor_value + 1;
            INSERT INTO sync_changes VALUES (account_id, cursor_value, gen_random_uuid(), 'category', entity, 1, 'upsert');
        END IF;
    END LOOP;

    FOR exercise_row IN
        SELECT c.id, c.name, own.id AS category_id
        FROM exercise_catalog c
        JOIN catalog_categories k ON k.key = c.category_key
        JOIN exercise_categories own ON own.user_id = account_id AND lower(btrim(own.name)) = lower(btrim(k.name))
        WHERE NOT EXISTS (SELECT 1 FROM exercises e WHERE e.user_id = account_id AND e.catalog_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM exercise_names n WHERE n.user_id = account_id AND n.normalized_name = lower(btrim(c.name)))
        ORDER BY c.id
    LOOP
        entity := gen_random_uuid();
        INSERT INTO exercises (user_id, id, catalog_id, category_id)
        VALUES (account_id, entity, exercise_row.id, exercise_row.category_id);
        INSERT INTO exercise_names (user_id, exercise_id, name, is_primary)
        VALUES (account_id, entity, exercise_row.name, true);
        cursor_value := cursor_value + 1;
        INSERT INTO sync_changes VALUES (account_id, cursor_value, gen_random_uuid(), 'exercise', entity, 1, 'upsert');
        added_exercises := added_exercises + 1;
    END LOOP;

    UPDATE users SET sync_sequence = cursor_value WHERE id = account_id AND sync_sequence <> cursor_value;
    RETURN added_exercises;
END;
$$;
REVOKE ALL ON FUNCTION reconcile_starter_library(uuid) FROM PUBLIC;

COMMIT;
