import fs from 'node:fs/promises';
import type { Logger } from '../logging/logger.js';
import type { FileRecord } from '../types/state.js';
import type { StravaClient } from '../api/strava-client.js';
import { StravaApiError } from '../api/errors.js';
import { sleep, AbortError } from '../utils/time.js';
import { withRetry, type RetryInfo } from './retry.js';
import { classifyUploadResponse } from './duplicate.js';

/** Terminal outcome of processing a single file (non-terminal states throw). */
export type UploadOutcome =
  | { status: 'uploaded'; uploadId: number; activityId: number }
  | { status: 'duplicate'; uploadId?: number; activityId?: number };

/** Options controlling a single {@link UploadWorker}. */
export interface UploadWorkerOptions {
  /** Retries for transient failures on each API call. */
  retries: number;
  /** Delay between upload status polls, in ms. Default 2000. */
  pollIntervalMs?: number;
  /** Maximum number of status polls before giving up. Default 60. */
  maxPollAttempts?: number;
  /** Base backoff delay for retries, in ms. */
  baseDelayMs?: number;
  /** Abort signal for graceful shutdown. */
  signal?: AbortSignal;
  /** File reader (injectable for tests). Default `fs.readFile`. */
  readFile?: (filePath: string) => Promise<Buffer>;
  /** Sleep function (injectable for tests). Default real {@link sleep}. */
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Callback invoked when a transient failure is retried. */
  onRetry?: (info: RetryInfo) => void;
}

/** Hooks the engine uses to persist intermediate progress. */
export interface UploadWorkerHooks {
  /** Called with the upload id as soon as the upload is created. */
  onUploadCreated?: (uploadId: number) => void;
}

/**
 * Uploads a single activity file and polls until Strava finishes processing it.
 * Designed to be resumable: if a record already has an upload id (an
 * interrupted run), it re-polls the existing upload instead of re-uploading,
 * which avoids creating duplicates.
 */
export class UploadWorker {
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;
  private readonly readFile: (filePath: string) => Promise<Buffer>;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(
    private readonly client: StravaClient,
    private readonly logger: Logger | undefined,
    private readonly options: UploadWorkerOptions,
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.maxPollAttempts = options.maxPollAttempts ?? 60;
    this.readFile = options.readFile ?? ((p) => fs.readFile(p));
    this.sleepFn = options.sleepFn ?? sleep;
  }

  /**
   * Process one file end-to-end.
   *
   * @param record - The file record to upload.
   * @param hooks - Optional persistence hooks.
   * @returns The terminal {@link UploadOutcome}.
   * @throws On non-retryable processing errors or exhausted retries.
   */
  async process(record: FileRecord, hooks: UploadWorkerHooks = {}): Promise<UploadOutcome> {
    let uploadId = record.uploadId;
    if (uploadId === undefined) {
      const created = await this.createUpload(record);
      if (created.status === 'duplicate') {
        return created;
      }
      uploadId = created.uploadId;
      hooks.onUploadCreated?.(uploadId);
      if (created.activityId !== undefined) {
        return { status: 'uploaded', uploadId, activityId: created.activityId };
      }
    }
    return this.pollUntilComplete(uploadId);
  }

  private async createUpload(
    record: FileRecord,
  ): Promise<UploadOutcome | { status: 'created'; uploadId: number; activityId?: number }> {
    const data = await this.readFile(record.filePath);
    let response;
    try {
      response = await this.run(() =>
        this.client.createUpload({
          fileName: record.fileName,
          data,
          params: { dataType: record.dataType, externalId: record.checksum || undefined },
        }),
      );
    } catch (error) {
      if (error instanceof StravaApiError && error.code === 'CONFLICT') {
        return { status: 'duplicate' };
      }
      throw error;
    }
    const classification = classifyUploadResponse(response);
    if (classification.kind === 'duplicate') {
      return { status: 'duplicate', uploadId: response.id, activityId: classification.activityId };
    }
    if (classification.kind === 'error') {
      throw new Error(`Strava rejected the upload: ${classification.message}`);
    }
    return {
      status: 'created',
      uploadId: response.id,
      activityId: classification.kind === 'ready' ? classification.activityId : undefined,
    };
  }

  private async pollUntilComplete(uploadId: number): Promise<UploadOutcome> {
    for (let attempt = 1; attempt <= this.maxPollAttempts; attempt += 1) {
      this.assertNotAborted();
      await this.sleepFn(this.pollIntervalMs, this.options.signal);
      const response = await this.run(() => this.client.getUpload(uploadId));
      const classification = classifyUploadResponse(response);
      switch (classification.kind) {
        case 'ready':
          return { status: 'uploaded', uploadId, activityId: classification.activityId };
        case 'duplicate':
          return { status: 'duplicate', uploadId, activityId: classification.activityId };
        case 'error':
          throw new Error(`Strava failed to process the upload: ${classification.message}`);
        default:
          this.logger?.debug(`Upload ${uploadId} still processing (poll ${attempt})`);
      }
    }
    throw new Error(
      `Upload ${uploadId} did not finish processing after ${this.maxPollAttempts} polls`,
    );
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    return withRetry(operation, {
      retries: this.options.retries,
      baseDelayMs: this.options.baseDelayMs,
      signal: this.options.signal,
      sleepFn: this.sleepFn,
      onRetry: this.options.onRetry,
    });
  }

  private assertNotAborted(): void {
    if (this.options.signal?.aborted) {
      throw new AbortError();
    }
  }
}
