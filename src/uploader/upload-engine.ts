import pLimit from 'p-limit';
import type { Logger } from '../logging/logger.js';
import type { FileRecord, ImportStats } from '../types/state.js';
import type { StateManager } from '../state/state-manager.js';
import type { ChecksumCache } from '../scanner/checksum.js';
import { AbortError, estimateEtaMs, sleep } from '../utils/time.js';
import { UploadWorker, type UploadWorkerOptions } from './upload-worker.js';

/** Live progress snapshot emitted after each processed file. */
export interface ProgressSnapshot {
  total: number;
  processed: number;
  uploaded: number;
  duplicates: number;
  failed: number;
  skipped: number;
  retries: number;
  inFlight: number;
  elapsedMs: number;
  etaMs: number;
}

/** Options controlling the {@link UploadEngine}. */
export interface UploadEngineOptions {
  /** Maximum concurrent uploads. Default 4. */
  concurrency?: number;
  /** Retries per API call for transient failures. Default 4. */
  retries?: number;
  /** Skip files whose content checksum was already uploaded. Default true. */
  skipDuplicates?: boolean;
  /** Also re-attempt previously-failed records. Default true. */
  retryFailed?: boolean;
  /** Simulate the run without calling the API. Default false. */
  dryRun?: boolean;
  /** Extra delay inserted after each upload, in ms. Default 0. */
  uploadDelayMs?: number;
  /** Poll interval passed to the worker, in ms. */
  pollIntervalMs?: number;
  /** Abort signal for graceful shutdown. */
  signal?: AbortSignal;
  /** Progress callback invoked after each processed file. */
  onProgress?: (snapshot: ProgressSnapshot) => void;
  /** Clock injectable for tests. Default `Date.now`. */
  now?: () => number;
  /** Sleep function injectable for tests. Default real {@link sleep}. */
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const FLUSH_EVERY = 25;

/**
 * Orchestrates concurrent, resumable, rate-limit-aware uploads over a work
 * queue derived from persisted state. Handles duplicate skipping, dry runs,
 * progress reporting, periodic checkpointing and graceful shutdown.
 */
export class UploadEngine {
  private readonly concurrency: number;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private runStart = 0;
  private queueLen = 0;
  private processedThisRun = 0;
  private retryCount = 0;
  private inFlight = 0;
  private dryWouldUpload = 0;
  private drySkipped = 0;
  private flushing = false;

  constructor(
    private readonly state: StateManager,
    private readonly worker: UploadWorker,
    private readonly cache: ChecksumCache,
    private readonly logger: Logger | undefined,
    private readonly options: UploadEngineOptions,
  ) {
    this.concurrency = Math.max(1, options.concurrency ?? 4);
    this.now = options.now ?? Date.now;
    this.sleepFn = options.sleepFn ?? sleep;
  }

  /**
   * Build a fully-wired engine from its collaborators.
   *
   * @remarks Convenience factory that constructs the {@link UploadWorker}.
   */
  static build(params: {
    state: StateManager;
    client: ConstructorParameters<typeof UploadWorker>[0];
    cache: ChecksumCache;
    logger?: Logger;
    options: UploadEngineOptions;
  }): UploadEngine {
    const workerOptions: UploadWorkerOptions = {
      retries: params.options.retries ?? 4,
      pollIntervalMs: params.options.pollIntervalMs,
      signal: params.options.signal,
      sleepFn: params.options.sleepFn,
      onRetry: () => {
        // Counting happens on the engine instance below.
      },
    };
    const worker = new UploadWorker(params.client, params.logger, workerOptions);
    const engine = new UploadEngine(
      params.state,
      worker,
      params.cache,
      params.logger,
      params.options,
    );
    workerOptions.onRetry = (info) => {
      engine.retryCount += 1;
      params.logger?.debug(`Retry ${info.attempt} in ${info.delayMs}ms: ${describe(info.error)}`);
    };
    return engine;
  }

  /**
   * Execute the import over all outstanding work.
   *
   * @returns Final {@link ImportStats} for the whole state.
   */
  async run(): Promise<ImportStats> {
    const queue = this.state.getWorkQueue({ includeFailed: this.options.retryFailed ?? true });
    this.queueLen = queue.length;
    this.runStart = this.now();
    if (queue.length === 0) {
      this.logger?.info('Nothing to do — all files already processed.');
      return this.state.getStats();
    }
    const limit = pLimit(this.concurrency);
    const tasks = queue.map((record) => limit(() => this.processOne(record)));
    try {
      await Promise.all(tasks);
    } finally {
      await this.cache.flush();
      await this.state.flush();
    }
    return this.state.getStats();
  }

  private async processOne(record: FileRecord): Promise<void> {
    if (this.isAborted()) {
      return;
    }
    this.inFlight += 1;
    try {
      const checksum = await this.cache.getChecksum(
        record.filePath,
        record.mtimeMs ?? 0,
        record.size,
      );
      this.state.setChecksum(record.filePath, checksum);
      if (this.trySkipDuplicate(record, checksum) || this.handleDryRun(record, checksum)) {
        return;
      }
      await this.upload(record);
    } catch (error) {
      this.handleError(record, error);
    } finally {
      this.inFlight -= 1;
      if (!this.options.dryRun && (this.options.uploadDelayMs ?? 0) > 0) {
        await this.sleepFn(this.options.uploadDelayMs as number, this.options.signal).catch(
          () => {},
        );
      }
      this.afterOne();
    }
  }

  private trySkipDuplicate(record: FileRecord, checksum: string): boolean {
    if ((this.options.skipDuplicates ?? true) === false) {
      return false;
    }
    const existing = this.state.findUploadedByChecksum(checksum);
    if (existing && existing.filePath !== record.filePath) {
      this.state.markSkipped(record.filePath, `Duplicate content of ${existing.filePath}`);
      this.drySkipped += 1;
      return true;
    }
    return false;
  }

  private handleDryRun(record: FileRecord, checksum: string): boolean {
    if (!this.options.dryRun) {
      return false;
    }
    this.dryWouldUpload += 1;
    this.logger?.info(`[dry-run] would upload ${record.fileName} (${checksum.slice(0, 12)})`);
    return true;
  }

  private async upload(record: FileRecord): Promise<void> {
    this.state.incrementAttempt(record.filePath);
    this.state.markStarted(record.filePath);
    const outcome = await this.worker.process(record, {
      onUploadCreated: (uploadId) => this.state.setUploadId(record.filePath, uploadId),
    });
    if (outcome.status === 'uploaded') {
      this.state.markUploaded(record.filePath, outcome);
      this.logger?.info(`Uploaded ${record.fileName} (activity ${outcome.activityId})`);
    } else {
      this.state.markDuplicate(record.filePath, outcome);
      this.logger?.info(`Duplicate ${record.fileName}`);
    }
  }

  private handleError(record: FileRecord, error: unknown): void {
    if (error instanceof AbortError) {
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    this.state.markFailed(record.filePath, message);
    this.logger?.error(`Failed ${record.fileName}: ${message}`);
  }

  private afterOne(): void {
    this.processedThisRun += 1;
    this.options.onProgress?.(this.getProgress());
    if (this.processedThisRun % FLUSH_EVERY === 0) {
      void this.safeFlush();
    }
  }

  private async safeFlush(): Promise<void> {
    if (this.flushing) {
      return;
    }
    this.flushing = true;
    try {
      await this.cache.flush();
      await this.state.flush();
    } catch (error) {
      this.logger?.warn(`Checkpoint flush failed: ${describe(error)}`);
    } finally {
      this.flushing = false;
    }
  }

  private getProgress(): ProgressSnapshot {
    const elapsedMs = this.now() - this.runStart;
    const etaMs = estimateEtaMs(this.processedThisRun, this.queueLen, elapsedMs);
    if (this.options.dryRun) {
      return {
        total: this.queueLen,
        processed: this.processedThisRun,
        uploaded: this.dryWouldUpload,
        duplicates: 0,
        failed: 0,
        skipped: this.drySkipped,
        retries: 0,
        inFlight: this.inFlight,
        elapsedMs,
        etaMs,
      };
    }
    const stats = this.state.getStats();
    const processed = stats.uploaded + stats.duplicates + stats.failed + stats.skipped;
    return {
      total: stats.total,
      processed,
      uploaded: stats.uploaded,
      duplicates: stats.duplicates,
      failed: stats.failed,
      skipped: stats.skipped,
      retries: this.retryCount,
      inFlight: this.inFlight,
      elapsedMs,
      etaMs,
    };
  }

  private isAborted(): boolean {
    return this.options.signal?.aborted === true;
  }

  /** Number of transient-failure retries performed during this run. */
  getRetryCount(): number {
    return this.retryCount;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
