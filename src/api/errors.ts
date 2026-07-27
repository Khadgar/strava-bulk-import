import { AxiosError } from 'axios';

/** Machine-readable classification of an API failure. */
export type StravaErrorCode =
  | 'UNAUTHORIZED' // 401
  | 'FORBIDDEN' // 403
  | 'NOT_FOUND' // 404
  | 'CONFLICT' // 409 (duplicate)
  | 'RATE_LIMITED' // 429
  | 'SERVER_ERROR' // 5xx
  | 'TIMEOUT' // request timed out
  | 'NETWORK' // connection reset / DNS / offline
  | 'VALIDATION' // 400 / 422
  | 'UNKNOWN';

/**
 * Normalized error type for every failure raised by the Strava client. Wraps
 * lower-level Axios/network errors into a consistent, classifiable shape.
 */
export class StravaApiError extends Error {
  /** HTTP status code, when the request reached the server. */
  readonly statusCode?: number;
  /** Machine-readable classification. */
  readonly code: StravaErrorCode;
  /** Whether the operation is safe to retry with backoff. */
  readonly retryable: boolean;
  /** Suggested delay before retrying, in milliseconds (e.g. from Retry-After). */
  readonly retryAfterMs?: number;
  /** Raw response body, when available. */
  readonly responseBody?: unknown;

  constructor(
    message: string,
    options: {
      code: StravaErrorCode;
      statusCode?: number;
      retryable: boolean;
      retryAfterMs?: number;
      responseBody?: unknown;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = 'StravaApiError';
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
    this.responseBody = options.responseBody;
  }
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const RETRYABLE_NET_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'ECONNREFUSED',
]);

/**
 * Convert any thrown value (Axios error, network error, etc.) into a
 * normalized {@link StravaApiError} with correct retry semantics.
 *
 * @param error - The value thrown by Axios or lower layers.
 * @returns A normalized {@link StravaApiError}.
 */
export function toStravaApiError(error: unknown): StravaApiError {
  if (error instanceof StravaApiError) {
    return error;
  }
  if (error instanceof AxiosError) {
    return fromAxiosError(error);
  }
  const message = error instanceof Error ? error.message : String(error);
  return new StravaApiError(message, { code: 'UNKNOWN', retryable: false, cause: error });
}

function fromAxiosError(error: AxiosError): StravaApiError {
  const status = error.response?.status;
  const body = error.response?.data;
  const retryAfterMs = parseRetryAfter(error.response?.headers);

  if (status === undefined) {
    return classifyNetworkError(error);
  }
  const code = statusToCode(status);
  const retryable = RETRYABLE_STATUS.has(status);
  return new StravaApiError(describeStatus(status, body, error.message), {
    code,
    statusCode: status,
    retryable,
    retryAfterMs,
    responseBody: body,
    cause: error,
  });
}

function classifyNetworkError(error: AxiosError): StravaApiError {
  const netCode = error.code ?? '';
  const isTimeout = netCode === 'ECONNABORTED' || /timeout/i.test(error.message);
  return new StravaApiError(error.message || 'Network error', {
    code: isTimeout ? 'TIMEOUT' : 'NETWORK',
    retryable: isTimeout || RETRYABLE_NET_CODES.has(netCode),
    cause: error,
  });
}

function statusToCode(status: number): StravaErrorCode {
  switch (status) {
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    case 400:
    case 422:
      return 'VALIDATION';
    default:
      return status >= 500 ? 'SERVER_ERROR' : 'UNKNOWN';
  }
}

function describeStatus(status: number, body: unknown, fallback: string): string {
  const apiMessage = extractApiMessage(body);
  return apiMessage ? `HTTP ${status}: ${apiMessage}` : `HTTP ${status}: ${fallback}`;
}

/** Extract Strava's human-readable message from an error response body. */
export function extractApiMessage(body: unknown): string | undefined {
  if (typeof body === 'string' && body.trim()) {
    return body.trim();
  }
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message) {
      const errors = Array.isArray(record.errors) ? ` (${JSON.stringify(record.errors)})` : '';
      return `${record.message}${errors}`;
    }
    if (typeof record.error === 'string' && record.error) {
      return record.error;
    }
  }
  return undefined;
}

function parseRetryAfter(headers: unknown): number | undefined {
  if (typeof headers !== 'object' || headers === null) {
    return undefined;
  }
  const raw = (headers as Record<string, unknown>)['retry-after'];
  if (raw === undefined) {
    return undefined;
  }
  const seconds = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}
