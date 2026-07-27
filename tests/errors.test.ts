import { describe, it, expect } from 'vitest';
import { AxiosError } from 'axios';
import { StravaApiError, toStravaApiError, extractApiMessage } from '../src/api/errors.js';

function httpError(
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {},
): AxiosError {
  const response = {
    status,
    statusText: '',
    data,
    headers,
    config: {} as never,
  };
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, {}, response as never);
}

describe('toStravaApiError', () => {
  it.each([
    [401, 'UNAUTHORIZED', false],
    [403, 'FORBIDDEN', false],
    [404, 'NOT_FOUND', false],
    [409, 'CONFLICT', false],
    [422, 'VALIDATION', false],
    [500, 'SERVER_ERROR', true],
    [502, 'SERVER_ERROR', true],
    [503, 'SERVER_ERROR', true],
  ])('maps HTTP %i to %s (retryable=%s)', (status, code, retryable) => {
    const error = toStravaApiError(httpError(status));
    expect(error.code).toBe(code);
    expect(error.statusCode).toBe(status);
    expect(error.retryable).toBe(retryable);
  });

  it('parses Retry-After on 429 responses', () => {
    const error = toStravaApiError(httpError(429, {}, { 'retry-after': '2' }));
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.retryable).toBe(true);
    expect(error.retryAfterMs).toBe(2000);
  });

  it('classifies network errors as retryable', () => {
    const error = toStravaApiError(new AxiosError('socket hang up', 'ECONNRESET'));
    expect(error.code).toBe('NETWORK');
    expect(error.retryable).toBe(true);
  });

  it('classifies timeouts as retryable', () => {
    const error = toStravaApiError(new AxiosError('timeout of 1000ms exceeded', 'ECONNABORTED'));
    expect(error.code).toBe('TIMEOUT');
    expect(error.retryable).toBe(true);
  });

  it('passes through existing StravaApiError instances', () => {
    const original = new StravaApiError('x', { code: 'UNKNOWN', retryable: false });
    expect(toStravaApiError(original)).toBe(original);
  });

  it('wraps unknown errors as non-retryable', () => {
    const error = toStravaApiError(new Error('boom'));
    expect(error.code).toBe('UNKNOWN');
    expect(error.retryable).toBe(false);
  });
});

describe('extractApiMessage', () => {
  it('reads Strava message and errors', () => {
    expect(extractApiMessage({ message: 'Bad Request', errors: [{ field: 'x' }] })).toContain(
      'Bad Request',
    );
    expect(extractApiMessage('plain text')).toBe('plain text');
    expect(extractApiMessage({})).toBeUndefined();
  });
});
