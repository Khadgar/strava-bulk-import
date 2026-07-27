import axios, { type AxiosInstance, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import type { Logger } from '../logging/logger.js';
import type { StravaAthlete, StravaUploadResponse, UploadParams } from '../types/strava.js';
import { type StravaApiError, toStravaApiError } from './errors.js';
import type { RateLimiter } from './rate-limiter.js';

/** Supplies (and refreshes) access tokens for the {@link StravaClient}. */
export interface TokenProvider {
  /** Return a currently-valid access token, refreshing if near expiry. */
  getAccessToken(): Promise<string>;
  /** Force a token refresh and return the new access token. */
  refresh(): Promise<string>;
}

/** File contents plus metadata for an upload request. */
export interface UploadInput {
  /** Original file name (used as the multipart filename). */
  fileName: string;
  /** Raw file bytes. */
  data: Buffer | Uint8Array;
  /** Strava upload parameters. */
  params: UploadParams;
}

/** Construction options for {@link StravaClient}. */
export interface StravaClientOptions {
  /** Base URL of the Strava v3 API. */
  apiBaseUrl: string;
  /** Token provider used to authenticate requests. */
  tokenProvider: TokenProvider;
  /** Shared rate limiter. */
  rateLimiter: RateLimiter;
  /** Optional logger. */
  logger?: Logger;
  /** Default per-request timeout in ms. Default 30000. */
  timeoutMs?: number;
  /** Pre-built Axios instance, primarily for testing. */
  axiosInstance?: AxiosInstance;
}

const UPLOAD_TIMEOUT_MS = 120_000;

/**
 * Thin, strongly-typed wrapper over the subset of the Strava REST API used by
 * this tool. Handles bearer-token injection, transparent 401 refresh-and-retry,
 * and rate-limit accounting. Transient-failure backoff is intentionally left to
 * the caller (see {@link withRetry}) so retry policy stays in one place.
 */
export class StravaClient {
  private readonly http: AxiosInstance;
  private readonly tokenProvider: TokenProvider;
  private readonly rateLimiter: RateLimiter;
  private readonly logger?: Logger;

  constructor(options: StravaClientOptions) {
    this.tokenProvider = options.tokenProvider;
    this.rateLimiter = options.rateLimiter;
    this.logger = options.logger;
    this.http =
      options.axiosInstance ??
      axios.create({
        baseURL: options.apiBaseUrl,
        timeout: options.timeoutMs ?? 30_000,
        // We classify status codes ourselves in `send`.
        validateStatus: () => true,
      });
  }

  /**
   * Fetch the authenticated athlete's profile (`GET /athlete`).
   *
   * @returns The {@link StravaAthlete}.
   */
  async getAthlete(): Promise<StravaAthlete> {
    const response = await this.request<StravaAthlete>({ method: 'GET', url: '/athlete' });
    return response.data;
  }

  /**
   * Create a new upload (`POST /uploads`) from in-memory file bytes.
   *
   * @param input - {@link UploadInput} with file bytes and parameters.
   * @returns The initial {@link StravaUploadResponse} (still processing).
   */
  async createUpload(input: UploadInput): Promise<StravaUploadResponse> {
    const form = buildUploadForm(input);
    const response = await this.request<StravaUploadResponse>({
      method: 'POST',
      url: '/uploads',
      data: form,
      timeout: UPLOAD_TIMEOUT_MS,
    });
    return response.data;
  }

  /**
   * Poll the status of an existing upload (`GET /uploads/{id}`).
   *
   * @param uploadId - The upload id returned by {@link createUpload}.
   * @returns The current {@link StravaUploadResponse}.
   */
  async getUpload(uploadId: number): Promise<StravaUploadResponse> {
    const response = await this.request<StravaUploadResponse>({
      method: 'GET',
      url: `/uploads/${uploadId}`,
    });
    return response.data;
  }

  /** Expose the rate limiter (e.g. for status reporting). */
  getRateLimiter(): RateLimiter {
    return this.rateLimiter;
  }

  private async request<T>(config: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    await this.rateLimiter.throttle();
    let token = await this.tokenProvider.getAccessToken();
    let response = await this.send<T>(config, token);

    if (response.status === 401) {
      this.logger?.warn('Access token rejected (401); refreshing and retrying once');
      token = await this.tokenProvider.refresh();
      await this.rateLimiter.throttle();
      response = await this.send<T>(config, token);
    }

    if (response.status >= 400) {
      throw this.buildError(response);
    }
    return response;
  }

  private async send<T>(config: AxiosRequestConfig, token: string): Promise<AxiosResponse<T>> {
    try {
      const response = await this.http.request<T>({
        ...config,
        headers: { ...config.headers, Authorization: `Bearer ${token}` },
      });
      this.rateLimiter.updateFromHeaders(response.headers as Record<string, unknown>);
      return response;
    } catch (error) {
      throw toStravaApiError(error);
    }
  }

  private buildError(response: AxiosResponse): StravaApiError {
    this.rateLimiter.updateFromHeaders(response.headers as Record<string, unknown>);
    const error = toStravaApiError(
      new axios.AxiosError(
        `Request failed with status ${response.status}`,
        undefined,
        response.config,
        response.request,
        response,
      ),
    );
    if (error.code === 'RATE_LIMITED') {
      this.rateLimiter.noteRateLimited(error.retryAfterMs);
    }
    return error;
  }
}

/** Build a multipart form body for an upload request. */
function buildUploadForm(input: UploadInput): FormData {
  const form = new FormData();
  form.append('data_type', input.params.dataType);
  if (input.params.name) form.append('name', input.params.name);
  if (input.params.description) form.append('description', input.params.description);
  if (input.params.externalId) form.append('external_id', input.params.externalId);
  if (input.params.trainer) form.append('trainer', '1');
  if (input.params.commute) form.append('commute', '1');
  const blob = new Blob([input.data], { type: 'application/octet-stream' });
  form.append('file', blob, input.fileName);
  return form;
}
