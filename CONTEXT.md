# LiftNotes

A private workout log. The planned account-backed version keeps workout logging available offline
after the first verified sign-in.

## Launch constraints

- The account-backed version must add no recurring cost beyond the existing VPS. No paid sender
  domain or email plan for now.
- Google sign-in is the only sign-in method at launch. Email-and-password sign-in is deferred and
  must verify email before granting access.
- Accounts and sync are available only on Hostinger. GitHub Pages remains local-only, with existing
  device data left in place.

## Deferred password sign-in

- Never store plaintext passwords. Use a maintained password-hashing library with a unique random
  salt per password and store the algorithm and cost parameters with the hash.
- The original request was salted SHA-512 with 50,000 iterations. Prefer Argon2id with a work factor
  benchmarked on the VPS when implementing. If SHA-512 compatibility is required, use
  PBKDF2-HMAC-SHA-512 with a then-current recommended work factor, not a custom repeated SHA-512
  loop.

## Language

**Verified Account**: A LiftNotes account that can access its workout data after an accepted sign-in
verifies the user's identity.

**Account Preferences**: Settings that follow the user across devices, such as whether the rest
timer is enabled.

**Starter Catalog**: The shared, curated list of built-in exercises that automatically appear in
each user's exercise library.

**Exercise Library**: The private collection of exercises a user can log, including their own copies
of built-ins and any custom exercises they create.

**Archived Exercise**: An exercise hidden from its owner's workout picker but still linked to past
workouts and records.

**Workout**: A training log for one calendar date, either a draft or finished.

**Workout Exercise**: An ordered exercise entry within a workout, containing an ordered list of
sets.

**Workout Sync Conflict**: Competing changes to a workout, including an edit versus a deletion, that
are preserved until the user chooses which outcome to keep.

**Exercise Sync Conflict**: Competing changes to the same exercise, such as a rename and an archive,
that are preserved until the user chooses which version to keep.

## Relationships

- Anyone with an eligible Google account can register without an invitation. LiftNotes does not send
  its own verification emails at launch.
- Workout data belongs to the **Verified Account**, not the device or sign-in method. Devices hold
  offline copies and sync changes to that same account.
- Each **Verified Account** has one set of **Account Preferences**, stored on the server and
  available offline. The running rest timer, selected screen, and automatic backup-download
  preference stay local to each device.
- Signing out with unsynced changes offers syncing first, exporting a backup before leaving, or
  explicitly confirming that unsynced changes may be discarded.
- Completed sign-out clears the account's offline data from that device without deleting the account
  or its synced data.
- Each **Verified Account** starts with its own **Exercise Library** and no workouts.
- Bringing existing data into an account is optional and user-initiated through the app's import
  feature; there is no automatic migration or required onboarding import.
- An import adds workouts on unused dates and skips exact duplicates. When an imported workout
  differs from an existing workout on the same date, the user sees both versions and chooses which
  to keep.
- New **Starter Catalog** entries automatically appear in each **Exercise Library** without
  overwriting user edits or reviving archived entries. If a built-in name is already in use in the
  library, the app leaves the existing exercise and its history unchanged and skips the automatic
  addition. The user can add the built-in manually under a different name.
- Users can archive built-in and custom exercises in their own library. Restoring an **Archived
  Exercise** brings back the same exercise, not a duplicate.
- Competing offline changes to the same exercise require the user to resolve an **Exercise Sync
  Conflict**; past workouts remain linked to that exercise throughout.
- The **Starter Catalog** starts with the existing LiftNotes defaults plus Front Squat, Bulgarian
  Split Squat, Dumbbell Romanian Deadlift, Barbell Hip Thrust, Barbell Row, Push-Up, and Chin-Up.
- A **Verified Account** has at most one **Workout** per training date.
- A **Workout** can contain several **Workout Exercises**, each with its own sets.
- A draft does not contribute to completed-workout statistics.
- At launch, sets record weight in kilograms and reps. For bodyweight exercises, `0 kg` means no
  added weight. Timed and distance-based logging are deferred.
- Changes to different workouts sync automatically; competing edits to the same workout require the
  user to resolve a **Workout Sync Conflict**.
- Deleting a **Workout** syncs to all devices on the account. If an offline edit competes with the
  deletion, the user chooses whether to keep the edited workout or keep it deleted.

## Example dialogue

> **Dev:** “Can I log sets at the gym without a connection?” **Domain expert:** “Yes. After the
> first verified sign-in, log or edit the **Workout** offline and sync it when the connection
> returns.”
