/**
 * Pause execution for the given number of milliseconds.
 *
 * @param ms - Delay in milliseconds.
 * @param signal - Optional abort signal to cancel the wait early.
 * @returns A promise that resolves after the delay (or rejects if aborted).
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Error thrown when a {@link sleep} (or similar) is aborted via signal. */
export class AbortError extends Error {
  constructor(message = 'Operation aborted') {
    super(message);
    this.name = 'AbortError';
  }
}

/**
 * Format a duration in milliseconds as `HH:MM:SS` (hours are unbounded).
 *
 * @param ms - Duration in milliseconds. Negative/NaN values render as `00:00:00`.
 * @returns Zero-padded `HH:MM:SS` string.
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return '00:00:00';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

/**
 * Estimate remaining time given progress so far.
 *
 * @param completed - Number of items completed.
 * @param total - Total number of items.
 * @param elapsedMs - Elapsed wall-clock time in milliseconds.
 * @returns Estimated remaining time in milliseconds (0 when indeterminate).
 */
export function estimateEtaMs(completed: number, total: number, elapsedMs: number): number {
  if (completed <= 0 || total <= 0 || completed >= total) {
    return 0;
  }
  const perItem = elapsedMs / completed;
  return Math.max(0, Math.round(perItem * (total - completed)));
}
