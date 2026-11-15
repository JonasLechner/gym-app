# LiftNotes

A private, offline-first workout log inspired by FitNotes. Built with Expo and React Native for
iPhone and the web.

## Install on iPhone for free (PWA)

The `main` branch is deployed to GitHub Pages automatically. After Pages is enabled in the
repository settings, open:

**https://jonaslechner.github.io/gym-app/**

In Safari, tap **Share → Add to Home Screen → Add**. LiftNotes then opens from its own icon and
works offline once its first online visit has finished installing the offline cache. Keep it online
for that initial download. No Expo Go, account, payment, or running PC is required.

Production builds precache the complete app (HTML, JavaScript, fonts, icons, and manifest) with
content integrity checks. Updates install in a separate versioned cache and wait until existing app
windows are closed before activation, so an open workout keeps using its original build. After
downloading an update online, close all LiftNotes windows/tabs and reopen to use it.

App data stays in Safari storage on that iPhone. By default, finishing a workout also exports a
backup named `LiftNotes-backup.json`. **More → Export backup** uses the same filename. Save it in
the same Files folder and choose **Replace** when iOS asks; the app no longer alternates A/B files.
The browser or Files may add a duplicate suffix instead, so check which file you saved. Clearing
Safari website data or deleting the home-screen app may remove its working data. Keep a current
backup outside Safari. Older A/B files remain supported for restoration.

## Safely restore a JSON backup

Open **More → Restore backup** and select your JSON file. LiftNotes validates its structure, real
dates, IDs, finite weights, integer reps, routines, and settings before offering restoration.
Unrelated or malformed JSON is rejected without replacing local data.

1. Review the selected file's workout/set counts. Restoration **replaces**, rather than merges with,
   the data currently on this device.
2. Tap **Export current data first**. Save the uniquely named
   `LiftNotes-before-restore-<timestamp>.json` in Files, separately from the edited import and
   regular backup. A download starting does not prove the file has been saved.
3. Check **I saved the separate safety backup in Files**, then tap **Restore this backup** and
   confirm the replacement. Keep the safety copy until you have checked your restored history.

Close other LiftNotes windows during restoration. If local data changed after the safety export,
restoration stops and requires a fresh safety copy. A successful restore is reported only after
storage has finished writing. Supported older backups receive explicit legacy defaults; same-day
sessions follow the lossless merge policy below.

## Hostinger deployment

For automatic deployment to the Hostinger VPS on pushes to `main`, follow the
[one-time setup instructions](deploy/hostinger/README.md). The VPS build serves the app at `/`; the
separate GitHub Pages build keeps `/gym-app/`.

## Development

```bash
npm install
npm start
```

Scan the QR code with Expo Go, or press `w` for the web version. Create a production web build with
`npm run build:web`.

## Workout persistence boundaries

- `src/store.tsx` owns React state, loading, and store actions; `src/appData.ts` owns framework-free
  defaults and load/restore normalization.
- `src/exercises.ts` owns exercise edits and former-name lookup. `src/exerciseStorage.ts` applies an
  edit to the latest saved data, rejects detected concurrent changes, and awaits the write.
- `src/workoutState.ts` owns framework-free workout merging and adoption of saved web snapshots. ID
  generation is injected so tests can be deterministic.
- `src/workoutStorage.ts` owns synchronous browser reads/writes and the storage key shared with
  AsyncStorage. It merges a workout into the latest stored state; parse and storage failures
  propagate rather than falling back to stale data.
- `src/workoutPersistence.ts` coordinates completed-workout saving and automatic backups;
  `src/backupData.ts` prepares the export payload and defines the shared backup filename. Draft
  autosaves do not go through backup coordination.
- `src/backupValidation.ts` validates imported JSON without React or storage dependencies.
- `src/backupRestore.ts` owns safety-snapshot reads and guarded, awaited replacement writes;
  `src/useBackupRestore.ts` connects those operations to the export UI and store.

Keep React and storage APIs out of workout-state transformations. The store retains its existing
persistence exports for compatibility; new browser-persistence callers should import
`workoutStorage` directly.

Run behavior and offline-cache tests without React Native:

```bash
npx tsx --test src/backupData.test.ts src/backupValidation.test.ts src/backupRestore.test.ts src/calendar.test.ts src/dates.test.ts src/exercises.test.ts src/exerciseStorage.test.ts src/fitnotesImport.test.ts src/plates.test.ts src/restTimer.test.ts src/useExerciseOrderScroll.test.ts src/workoutDays.test.ts src/workoutState.test.ts src/features/workout/exerciseRecords.test.ts src/features/records/personalRecords.test.ts
node --test scripts/offline.test.mjs
```

## One workout per day

Each date has at most one workout. Existing same-day sessions are merged on load/restore, retaining
all sets and combining notes. Exercises with the same name (case-insensitive) share one entry. If
any merged session is a draft, the whole day remains a draft until **Finish**. Moving a workout onto
an occupied date is rejected; selecting a date in Workout opens that date's existing workout.

## Count-up rest timer

In **Workout**, tapping **Add Set** starts or restarts the timer at **0:00**, counting upwards.
**Reset** starts it again at zero without changing any sets; the close button stops it. Editing set
values, copying a workout, and adding sets in a copy preview or History editor do not restart it.

The timer keeps its start time when switching tabs and recalculates elapsed time when returning from
the background, rather than counting interval callbacks. Finishing/deleting the workout, changing
its training date, or disabling **More → Count-up rest timer** stops it. A full app reload also
stops it: active timer state is session-only and is not included in JSON backups. Older backups with
a countdown duration still restore; the obsolete duration is discarded.

## Calendar navigation

All month calendars—History, workout date selection, History editing, and copying a workout—use
horizontal swipes instead of arrow buttons. **Swipe left** for the next month and **swipe right**
for the previous one. Vertical swipes still scroll the page, including when started on the calendar.

**Today** returns to the current month. History also selects today's day. In date pickers it only
browses back to today: tap a day to apply a date, or **Cancel** to leave the workout date unchanged.
The copy calendar still allows only eligible earlier completed workouts. Date pickers cannot browse
beyond the current month or select future dates.

Horizontal trackpad scrolling (or **Shift + mouse wheel**) also changes months, once per gesture so
momentum does not skip months. Regular vertical wheel scrolling moves the page. For keyboard
navigation, focus the month heading and use **Left / Right** or **Page Up / Page Down**. The native
month control supports screen-reader increment/decrement actions. All views share
`src/MonthCalendar.tsx`; `src/calendar.ts` contains framework-free month/grid and gesture rules.

## Edit exercises

Tap the blue pencil beside an exercise in **Exercises** to change its name or muscle group, then
**Save changes**. Changes update its completed workouts and drafts without changing sets, comments,
notes, dates, or routine references. **Cancel** discards the form changes.

Renames keep the exercise's history, Progress charts, and core-lift records together, including the
SBD total. Former names stay attached to the same exercise so CSV reimports remain duplicate-aware
and old workout autosaves cannot recreate a renamed exercise. Names belonging to another exercise
(including its former names) are rejected rather than silently merging exercises. Adding an exercise
under an existing or former name reuses that exercise.

Edits survive reloads and JSON export/restore, including explicit overrides of legacy muscle-group
corrections. Save failures leave the editor open. Close other LiftNotes windows before saving an
exercise edit; the concurrent-change checks are not a cross-window transaction.

## Exercise order

Use the up/down arrows to move an exercise. Workout, copy preview, History, and the History editor
scroll to the moved exercise after its new position is laid out, keeping its header visible.
Reordering in the History editor still takes effect only when you save; copy preview changes do not
alter the original workout.

## Personal records

Open **More → Personal records** for Squat, Bench, and Deadlift. The overview shows the heaviest set
for each lift, including its best reps at that weight and achievement date. Select a lift to see the
highest reps at each exact weight or its chronological weight/rep record history. Drafts and
zero-rep sets are excluded. Ties retain the first achievement date, and exercise variants are not
pooled. These records share their calculation rules with live workout trophies; estimated 1RM is not
a separate record category. The **SBD Total** sums the three all-time heaviest sets, across all
dates, and stays blank until every lift has a record. It is a gym total, not a competition total.

## CSV import

Choose **More → Import FitNotes CSV**. The importer accepts the format of the included FitNotes
export. Kilogram units are retained; pounds are converted to kilograms (rounded to six decimal
places). Missing/unsupported units and invalid weights reject the import before data is changed.
Rows sharing a date merge into that day's workout, retaining its draft status. Duplicate sets are
skipped on repeated imports, including imports into drafts; repeated identical sets within a single
export retain their original count.
