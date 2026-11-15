/** Wall-clock elapsed time stays correct when browser callbacks are suspended in the background. */
export function elapsedRestSeconds(startedAt: number, now: number): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now))
    throw new Error('Rest timer timestamps must be finite.');
  return Math.max(0, Math.floor((now - startedAt) / 1000));
}

export function formatRestTime(seconds: number): string {
  if (!Number.isSafeInteger(seconds) || seconds < 0)
    throw new Error('Rest timer seconds must be a nonnegative integer.');
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
