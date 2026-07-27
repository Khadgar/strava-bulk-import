import { describe, it, expect, vi } from 'vitest';
import {
  RateLimiter,
  parseLimitPair,
  parseRateLimitHeaders,
  millisUntilNextWindow,
  isSameWindow,
  SHORT_TERM_WINDOW_MS,
} from '../src/api/rate-limiter.js';

// A time whose 15-minute window boundary math is easy to reason about.
const NOW = 90_100_000; // window index 100, 800000ms until next boundary
const NEXT_BOUNDARY = 90_900_000;

describe('parseLimitPair', () => {
  it('parses "short,daily" pairs', () => {
    expect(parseLimitPair('600,30000')).toEqual([600, 30000]);
    expect(parseLimitPair(['200,2000'])).toEqual([200, 2000]);
  });

  it('returns undefined for malformed values', () => {
    expect(parseLimitPair('600')).toBeUndefined();
    expect(parseLimitPair('a,b')).toBeUndefined();
    expect(parseLimitPair(undefined)).toBeUndefined();
  });
});

describe('parseRateLimitHeaders', () => {
  it('builds a snapshot from case-insensitive headers', () => {
    const snapshot = parseRateLimitHeaders(
      { 'X-RateLimit-Limit': '600,30000', 'X-RateLimit-Usage': '10,200' },
      NOW,
    );
    expect(snapshot).toEqual({
      shortTermLimit: 600,
      dailyLimit: 30000,
      shortTermUsage: 10,
      dailyUsage: 200,
      readAt: NOW,
    });
  });

  it('returns undefined when headers are absent', () => {
    expect(parseRateLimitHeaders({}, NOW)).toBeUndefined();
  });
});

describe('window helpers', () => {
  it('computes time to the next epoch-aligned window', () => {
    expect(millisUntilNextWindow(NOW, SHORT_TERM_WINDOW_MS)).toBe(NEXT_BOUNDARY - NOW);
  });

  it('detects same/different windows', () => {
    expect(isSameWindow(NOW, NOW + 1000, SHORT_TERM_WINDOW_MS)).toBe(true);
    expect(isSameWindow(NOW, NEXT_BOUNDARY + 1, SHORT_TERM_WINDOW_MS)).toBe(false);
  });
});

describe('RateLimiter.computeWaitMs', () => {
  it('is zero with no snapshot or low usage', () => {
    const rl = new RateLimiter({ now: () => NOW });
    expect(rl.computeWaitMs()).toBe(0);
    rl.updateFromHeaders({ 'x-ratelimit-limit': '600,30000', 'x-ratelimit-usage': '10,10' });
    expect(rl.computeWaitMs()).toBe(0);
  });

  it('waits until the next window when near the short-term limit', () => {
    const rl = new RateLimiter({ now: () => NOW, reserve: 2 });
    rl.updateFromHeaders({ 'x-ratelimit-limit': '600,30000', 'x-ratelimit-usage': '599,100' });
    expect(rl.computeWaitMs()).toBe(NEXT_BOUNDARY - NOW + 500);
  });

  it('ignores stale usage once the window has rolled over', () => {
    const rl = new RateLimiter({ now: () => NOW, reserve: 2 });
    rl.updateFromHeaders({ 'x-ratelimit-limit': '600,30000', 'x-ratelimit-usage': '599,100' });
    expect(rl.computeWaitMs(NEXT_BOUNDARY + 1)).toBe(0);
  });

  it('honors an explicit 429 with Retry-After', () => {
    const rl = new RateLimiter({ now: () => NOW });
    rl.noteRateLimited(5000);
    expect(rl.computeWaitMs(NOW)).toBe(5000);
  });

  it('blocks until the next window on a 429 without Retry-After', () => {
    const rl = new RateLimiter({ now: () => NOW });
    rl.noteRateLimited();
    expect(rl.computeWaitMs(NOW)).toBe(NEXT_BOUNDARY - NOW);
  });
});

describe('RateLimiter.throttle', () => {
  it('enforces a minimum spacing between requests', async () => {
    const clock = 1000;
    const sleepFn = vi.fn(async () => {});
    const rl = new RateLimiter({ now: () => clock, sleepFn, minIntervalMs: 500 });
    await rl.throttle();
    expect(sleepFn).not.toHaveBeenCalled();
    expect(rl.computeWaitMs(1000)).toBe(500);
    expect(rl.computeWaitMs(1600)).toBe(0);
  });

  it('sleeps for the computed delay when throttled', async () => {
    const sleepFn = vi.fn(async () => {});
    const rl = new RateLimiter({ now: () => NOW, sleepFn });
    rl.noteRateLimited(3000);
    await rl.throttle();
    expect(sleepFn).toHaveBeenCalledWith(3000, undefined);
  });
});
