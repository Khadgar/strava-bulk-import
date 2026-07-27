import { StravaApiError } from '../api/errors.js';
import { sleep, AbortError } from '../utils/time.js';

/** Options controlling {@link withRetry} behavior. */
export interface RetryOptions {
  /** Maximum number of *retries* after the initial attempt. */
  retries: number;
  /** Base delay for the first backoff, in ms. Default 1000. */
  baseDelayMs?: number;
  /** Upper bound on any single backoff delay, in ms. Default 60000. */
  maxDelayMs?: number;
  /** Exponential growth factor. Default 2. */
  factor?: number;
  /** Apply full jitter to spread retries. Default true. */
  jitter?: boolean;
  /** Predicate deciding whether an error is retryable. */
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  /** Callback invoked before each retry sleep. */
  onRetry?: (info: RetryInfo) => void;
  /** Abort signal to cancel pending retries/sleeps. */
  signal?: AbortSignal;
  /** RNG in `[0,1)`, injectable for deterministic tests. Default `Math.random`. */
  random?: () => number;
  /** Sleep function, injectable for tests. Default real {@link sleep}. */
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Diagnostic details passed to the {@link RetryOptions.onRetry} callback. */
export interface RetryInfo {
  /** 1-based index of the attempt that just failed. */
  attempt: number;
  /** The error that triggered the retry. */
  error: unknown;
  /** Delay before the next attempt, in ms. */
  delayMs: number;
}

/**
 * Compute an exponential-backoff delay with optional full jitter.
 *
 * @param attempt - 1-based attempt number that failed.
 * @param options - Backoff shape parameters.
 * @returns Delay in milliseconds before the next attempt.
 */
export function computeBackoffDelay(
  attempt: number,
  options: {
    baseDelayMs?: number;
    maxDelayMs?: number;
    factor?: number;
    jitter?: boolean;
    random?: () => number;
    retryAfterMs?: number;
  } = {},
): number {
  const base = options.baseDelayMs ?? 1000;
  const max = options.maxDelayMs ?? 60000;
  const factor = options.factor ?? 2;
  const raw = Math.min(max, base * Math.pow(factor, Math.max(0, attempt - 1)));
  const random = options.random ?? Math.random;
  let delay = options.jitter === false ? raw : random() * raw;
  if (options.retryAfterMs !== undefined) {
    delay = Math.max(delay, options.retryAfterMs);
  }
  return Math.min(max, Math.round(delay));
}

/**
 * Default retry predicate: retry only errors explicitly marked retryable
 * (e.g. rate limits, 5xx, timeouts, network failures).
 *
 * @param error - The thrown error.
 */
export function defaultShouldRetry(error: unknown): boolean {
  if (error instanceof StravaApiError) {
    return error.retryable;
  }
  if (error instanceof AbortError) {
    return false;
  }
  return false;
}

/**
 * Execute an async operation with exponential-backoff retries. The operation
 * receives the 1-based attempt number so it can adapt if needed.
 *
 * @typeParam T - The operation's return type.
 * @param operation - The async operation to execute/retry.
 * @param options - {@link RetryOptions} controlling retry behavior.
 * @returns The operation's resolved value.
 * @throws The final error if all attempts are exhausted or the error is fatal.
 */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const shouldRetry = options.shouldRetry ?? defaultShouldRetry;
  const sleepFn = options.sleepFn ?? sleep;
  const maxAttempts = Math.max(1, options.retries + 1);

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new AbortError();
    }
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      const isLastAttempt = attempt >= maxAttempts;
      if (isLastAttempt || !shouldRetry(error, attempt)) {
        throw error;
      }
      const retryAfterMs = error instanceof StravaApiError ? error.retryAfterMs : undefined;
      const delayMs = computeBackoffDelay(attempt, {
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: options.maxDelayMs,
        factor: options.factor,
        jitter: options.jitter,
        random: options.random,
        retryAfterMs,
      });
      options.onRetry?.({ attempt, error, delayMs });
      await sleepFn(delayMs, options.signal);
    }
  }
  throw lastError;
}
