import type { RateLimitSnapshot } from '../types/strava.js';
import type { Logger } from '../logging/logger.js';
import { sleep } from '../utils/time.js';

/** Length of Strava's short-term rate-limit window (15 minutes) in ms. */
export const SHORT_TERM_WINDOW_MS = 15 * 60 * 1000;
/** Length of Strava's daily rate-limit window (24 hours) in ms. */
export const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Options controlling {@link RateLimiter} behavior. */
export interface RateLimiterOptions {
  /** Number of requests to hold in reserve below each hard limit. Default 2. */
  reserve?: number;
  /** Minimum spacing enforced between consecutive requests, in ms. Default 0. */
  minIntervalMs?: number;
  /** Clock function, injectable for tests. Defaults to `Date.now`. */
  now?: () => number;
  /** Sleep function, injectable for tests. Defaults to real {@link sleep}. */
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Optional logger for throttle diagnostics. */
  logger?: Logger;
}

/**
 * Parse a Strava `limit`/`usage` header value of the form `"600,30000"` into a
 * `[shortTerm, daily]` tuple.
 *
 * @param value - Raw header value (string or single-element array).
 * @returns Tuple `[shortTerm, daily]`, or undefined if unparsable.
 */
export function parseLimitPair(value: unknown): [number, number] | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') {
    return undefined;
  }
  const parts = raw.split(',').map((p) => Number(p.trim()));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) {
    return undefined;
  }
  return [parts[0], parts[1]];
}

/**
 * Extract a {@link RateLimitSnapshot} from a set of HTTP response headers.
 * Returns undefined when the rate-limit headers are absent.
 *
 * @param headers - Header map (case-insensitive keys as provided by Axios).
 * @param now - Current time in epoch ms (defaults to `Date.now`).
 */
export function parseRateLimitHeaders(
  headers: Record<string, unknown>,
  now: number = Date.now(),
): RateLimitSnapshot | undefined {
  const lower = lowercaseKeys(headers);
  const limit = parseLimitPair(lower['x-ratelimit-limit']);
  const usage = parseLimitPair(lower['x-ratelimit-usage']);
  if (!limit || !usage) {
    return undefined;
  }
  return {
    shortTermLimit: limit[0],
    dailyLimit: limit[1],
    shortTermUsage: usage[0],
    dailyUsage: usage[1],
    readAt: now,
  };
}

/**
 * Tracks Strava rate-limit usage from response headers and proactively delays
 * outgoing requests so the documented 15-minute and daily limits are never
 * exceeded. Also honors explicit 429 responses.
 */
export class RateLimiter {
  private snapshot?: RateLimitSnapshot;
  private blockedUntil = 0;
  private lastRequestAt = 0;
  private readonly reserve: number;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly logger?: Logger;

  constructor(options: RateLimiterOptions = {}) {
    this.reserve = Math.max(0, options.reserve ?? 2);
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 0);
    this.now = options.now ?? Date.now;
    this.sleepFn = options.sleepFn ?? sleep;
    this.logger = options.logger;
  }

  /**
   * Update internal usage tracking from a response's headers.
   *
   * @param headers - Response headers (as provided by Axios).
   */
  updateFromHeaders(headers: Record<string, unknown>): void {
    const snapshot = parseRateLimitHeaders(headers, this.now());
    if (snapshot) {
      this.snapshot = snapshot;
    }
  }

  /**
   * Record that the server returned HTTP 429, blocking further requests until
   * either the provided delay elapses or the current short-term window resets.
   *
   * @param retryAfterMs - Delay hint from the `Retry-After` header, if any.
   */
  noteRateLimited(retryAfterMs?: number): void {
    const now = this.now();
    const until =
      retryAfterMs !== undefined
        ? now + retryAfterMs
        : now + millisUntilNextWindow(now, SHORT_TERM_WINDOW_MS);
    this.blockedUntil = Math.max(this.blockedUntil, until);
    if (this.snapshot) {
      this.snapshot.shortTermUsage = Math.max(
        this.snapshot.shortTermUsage,
        this.snapshot.shortTermLimit,
      );
    }
  }

  /**
   * Compute how long the caller must wait (in ms) before issuing the next
   * request without violating any limit. Pure with respect to the injected
   * clock — exposed for testing.
   *
   * @param now - Current epoch ms (defaults to the injected clock).
   */
  computeWaitMs(now: number = this.now()): number {
    let wait = Math.max(0, this.blockedUntil - now);
    if (this.minIntervalMs > 0) {
      wait = Math.max(wait, this.lastRequestAt + this.minIntervalMs - now);
    }
    const snapshot = this.snapshot;
    if (snapshot) {
      if (
        isSameWindow(snapshot.readAt, now, SHORT_TERM_WINDOW_MS) &&
        snapshot.shortTermUsage >= snapshot.shortTermLimit - this.reserve
      ) {
        wait = Math.max(wait, millisUntilNextWindow(now, SHORT_TERM_WINDOW_MS) + 500);
      }
      if (
        isSameWindow(snapshot.readAt, now, DAILY_WINDOW_MS) &&
        snapshot.dailyUsage >= snapshot.dailyLimit - this.reserve
      ) {
        wait = Math.max(wait, millisUntilNextWindow(now, DAILY_WINDOW_MS) + 500);
      }
    }
    return Math.max(0, Math.round(wait));
  }

  /**
   * Block until it is safe to issue the next request, then record the request
   * time. Should be awaited immediately before each API call.
   *
   * @param signal - Optional abort signal to cancel the wait.
   */
  async throttle(signal?: AbortSignal): Promise<void> {
    const wait = this.computeWaitMs();
    if (wait > 0) {
      this.logger?.debug(`Rate limiter pausing for ${wait}ms`, { wait });
      await this.sleepFn(wait, signal);
    }
    this.lastRequestAt = this.now();
  }

  /** Return the most recent rate-limit snapshot, if any. */
  getSnapshot(): RateLimitSnapshot | undefined {
    return this.snapshot;
  }
}

function lowercaseKeys(headers: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers)) {
    result[key.toLowerCase()] = value;
  }
  return result;
}

/** Milliseconds until the next window boundary aligned to the Unix epoch. */
export function millisUntilNextWindow(now: number, windowMs: number): number {
  const next = (Math.floor(now / windowMs) + 1) * windowMs;
  return next - now;
}

/** Whether two timestamps fall in the same epoch-aligned window. */
export function isSameWindow(a: number, b: number, windowMs: number): boolean {
  return Math.floor(a / windowMs) === Math.floor(b / windowMs);
}
