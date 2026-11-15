import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialData, normalizeAppData } from './appData';
import { validateBackup } from './backupValidation';
import { elapsedRestSeconds, formatRestTime } from './restTimer';

test('elapsed rest time starts at zero and advances on whole-second boundaries', () => {
  assert.equal(elapsedRestSeconds(0, 0), 0);
  assert.equal(elapsedRestSeconds(0, 999), 0);
  assert.equal(elapsedRestSeconds(0, 1000), 1);
  assert.equal(elapsedRestSeconds(10_000, 11_999), 1);
  assert.equal(elapsedRestSeconds(10_000, 12_000), 2);
});

test('background time is derived from timestamps rather than missed interval callbacks', () => {
  const start = 10_000;
  assert.equal(elapsedRestSeconds(start, start + 307_999), 307);
  assert.equal(formatRestTime(elapsedRestSeconds(start, start + 307_999)), '5:07');
  assert.equal(elapsedRestSeconds(start, start + 7_200_000), 7200);
});

test('resetting the start timestamp returns to zero and counting continues', () => {
  assert.equal(elapsedRestSeconds(1000, 61_000), 60);
  const resetAt = 61_000;
  assert.equal(elapsedRestSeconds(resetAt, resetAt), 0);
  assert.equal(elapsedRestSeconds(resetAt, resetAt + 1000), 1);
});

test('a clock moving backwards cannot display negative elapsed time', () => {
  assert.equal(elapsedRestSeconds(10_000, 9000), 0);
  assert.equal(elapsedRestSeconds(10_000, 10_000), 0);
});

test('invalid timestamps fail explicitly', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.throws(() => elapsedRestSeconds(value, 1000), /timestamps must be finite/);
    assert.throws(() => elapsedRestSeconds(1000, value), /timestamps must be finite/);
  }
});

test('elapsed time is formatted as unbounded minutes and two-digit seconds', () => {
  for (const [seconds, expected] of [
    [0, '0:00'],
    [1, '0:01'],
    [9, '0:09'],
    [59, '0:59'],
    [60, '1:00'],
    [61, '1:01'],
    [3599, '59:59'],
    [3600, '60:00'],
    [86400, '1440:00'],
  ] as const)
    assert.equal(formatRestTime(seconds), expected);
});

test('invalid elapsed values are not silently formatted as a clock', () => {
  for (const value of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => formatRestTime(value), /nonnegative integer/);
});

test('legacy countdown settings migrate without changing workouts or the enabled preference', () => {
  let id = 0;
  const source = normalizeAppData(
    createInitialData(() => `definition-${++id}`),
    () => assert.fail('No new IDs'),
  );
  source.workouts = [
    {
      id: 'workout',
      date: '2026-01-01',
      draft: true,
      note: 'Keep note',
      exercises: [
        {
          id: 'entry',
          name: 'Barbell Squat',
          category: 'Legs',
          sets: [{ id: 'set', weight: 80.25, reps: 5, comment: 'Keep comment' }],
        },
      ],
    },
  ];
  for (const timerEnabled of [true, false]) {
    const expected = { ...source, settings: { ...source.settings, timerEnabled } };
    for (const restSeconds of [1, 120, 600]) {
      const legacy = { ...expected, settings: { ...expected.settings, restSeconds } };
      const before = structuredClone(legacy);
      assert.deepEqual(
        normalizeAppData(legacy, () => assert.fail('No new IDs')),
        expected,
      );
      assert.deepEqual(validateBackup(legacy), expected);
      assert.deepEqual(legacy, before);
    }
  }
  assert.equal('restSeconds' in source.settings, false);
});

test('malformed legacy countdown durations remain rejected before restoration', () => {
  let id = 0;
  const source = createInitialData(() => `definition-${++id}`);
  for (const restSeconds of [0, -1, 1.5, Infinity, '120', null]) {
    assert.throws(
      () => validateBackup({ ...source, settings: { ...source.settings, restSeconds } }),
      /Invalid backup: settings.restSeconds/,
    );
  }
});
