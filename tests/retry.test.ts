import { describe, it, expect, vi } from 'vitest';
import { computeBackoffDelay, defaultShouldRetry, withRetry } from '../src/uploader/retry.js';
import { StravaApiError } from '../src/api/errors.js';
import { AbortError } from '../src/utils/time.js';

function retryable(): StravaApiError {
  return new StravaApiError('boom', { code: 'SERVER_ERROR', statusCode: 500, retryable: true });
}
function fatal(): StravaApiError {
  return new StravaApiError('nope', { code: 'FORBIDDEN', statusCode: 403, retryable: false });
}

describe('computeBackoffDelay', () => {
  it('grows exponentially without jitter and respects the cap', () => {
    const opts = { baseDelayMs: 1000, factor: 2, jitter: false, maxDelayMs: 10_000 };
    expect(computeBackoffDelay(1, opts)).toBe(1000);
    expect(computeBackoffDelay(2, opts)).toBe(2000);
    expect(computeBackoffDelay(3, opts)).toBe(4000);
    expect(computeBackoffDelay(10, opts)).toBe(10_000);
  });

  it('applies full jitter using the injected RNG', () => {
    const delay = computeBackoffDelay(3, { baseDelayMs: 1000, factor: 2, random: () => 0.5 });
    expect(delay).toBe(2000); // 0.5 * min(max, 4000)
  });

  it('never returns less than retryAfterMs', () => {
    const delay = computeBackoffDelay(1, { baseDelayMs: 100, jitter: false, retryAfterMs: 5000 });
    expect(delay).toBe(5000);
  });
});

describe('defaultShouldRetry', () => {
  it('retries only retryable Strava errors', () => {
    expect(defaultShouldRetry(retryable())).toBe(true);
    expect(defaultShouldRetry(fatal())).toBe(false);
    expect(defaultShouldRetry(new AbortError())).toBe(false);
    expect(defaultShouldRetry(new Error('generic'))).toBe(false);
  });
});

describe('withRetry', () => {
  const noSleep = vi.fn(async () => {});

  it('returns immediately on success', async () => {
    const op = vi.fn(async () => 'ok');
    const result = await withRetry(op, { retries: 3, sleepFn: noSleep });
    expect(result).toBe('ok');
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('retries retryable errors then succeeds', async () => {
    const onRetry = vi.fn();
    let calls = 0;
    const op = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw retryable();
      return 'done';
    });
    const result = await withRetry(op, {
      retries: 5,
      sleepFn: noSleep,
      random: () => 1,
      onRetry,
    });
    expect(result).toBe('done');
    expect(op).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('does not retry fatal errors', async () => {
    const op = vi.fn(async () => {
      throw fatal();
    });
    await expect(withRetry(op, { retries: 5, sleepFn: noSleep })).rejects.toThrow('nope');
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('throws the last error after exhausting retries', async () => {
    const op = vi.fn(async () => {
      throw retryable();
    });
    await expect(withRetry(op, { retries: 2, sleepFn: noSleep, random: () => 1 })).rejects.toThrow(
      'boom',
    );
    expect(op).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('aborts before running when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const op = vi.fn(async () => 'never');
    await expect(
      withRetry(op, { retries: 3, sleepFn: noSleep, signal: controller.signal }),
    ).rejects.toBeInstanceOf(AbortError);
    expect(op).not.toHaveBeenCalled();
  });
});
