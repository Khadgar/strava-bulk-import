import type {
  ChecksumEntry,
  FileRecord,
  ImportState,
  ImportStats,
  UploadStatus,
} from '../types/state.js';
import type { ScannedFile } from '../scanner/file-scanner.js';
import type { StateBackend } from './backend.js';
import type { CsvLogger } from './csv-logger.js';

/** Current on-disk state schema version. */
export const STATE_VERSION = 1;

/** Statuses considered terminal successes (no further work needed). */
const DONE_STATUSES: ReadonlySet<UploadStatus> = new Set(['uploaded', 'duplicate', 'skipped']);

/**
 * Create a fresh, empty import state for a source directory.
 *
 * @param sourceDir - Absolute source directory path.
 * @returns A new {@link ImportState}.
 */
export function createEmptyState(sourceDir: string): ImportState {
  const now = new Date().toISOString();
  return {
    version: STATE_VERSION,
    createdAt: now,
    updatedAt: now,
    sourceDir,
    records: {},
    uploadedChecksums: {},
  };
}

/**
 * Compute aggregate statistics from a state snapshot. Pure and side-effect free.
 *
 * @param state - The state to summarize.
 * @returns The computed {@link ImportStats}.
 */
export function computeStats(state: ImportState): ImportStats {
  const stats: ImportStats = {
    total: 0,
    uploaded: 0,
    duplicates: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    retries: 0,
  };
  for (const record of Object.values(state.records)) {
    stats.total += 1;
    stats.retries += Math.max(0, record.attempts - 1);
    switch (record.status) {
      case 'uploaded':
        stats.uploaded += 1;
        break;
      case 'duplicate':
        stats.duplicates += 1;
        break;
      case 'failed':
        stats.failed += 1;
        break;
      case 'skipped':
        stats.skipped += 1;
        break;
      default:
        stats.pending += 1;
    }
  }
  return stats;
}

/** Options for {@link StateManager}. */
export interface StateManagerOptions {
  /** Optional CSV logger written on {@link StateManager.flush}. */
  csvLogger?: CsvLogger;
  /** Minimum interval between throttled background saves, in ms. Default 750. */
  minIntervalMs?: number;
  /** Clock injectable for tests. Default `Date.now`. */
  now?: () => number;
}

/**
 * Owns the in-memory import state and coordinates crash-safe persistence.
 * Background saves are coalesced/throttled to bound disk I/O for large imports;
 * {@link flush} forces an immediate, complete write (state + CSV).
 */
export class StateManager {
  private dirty = false;
  private writing = false;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private readonly minIntervalMs: number;
  private readonly now: () => number;

  private constructor(
    private readonly backend: StateBackend,
    private state: ImportState,
    private readonly options: StateManagerOptions,
  ) {
    this.minIntervalMs = options.minIntervalMs ?? 750;
    this.now = options.now ?? Date.now;
  }

  /**
   * Load existing state or create a new one for the given source directory.
   *
   * @param backend - The persistence backend.
   * @param params - Source directory and manager options.
   * @returns A ready {@link StateManager}.
   */
  static async create(
    backend: StateBackend,
    params: { sourceDir: string } & StateManagerOptions,
  ): Promise<StateManager> {
    const existing = await backend.load();
    const state = existing ?? createEmptyState(params.sourceDir);
    if (existing && params.sourceDir) {
      state.sourceDir = params.sourceDir;
    }
    return new StateManager(backend, state, params);
  }

  /** The current state snapshot (do not mutate directly). */
  getState(): ImportState {
    return this.state;
  }

  /** All file records as an array (insertion order). */
  getRecords(): FileRecord[] {
    return Object.values(this.state.records);
  }

  /** Look up a single record by absolute path. */
  getRecord(filePath: string): FileRecord | undefined {
    return this.state.records[filePath];
  }

  /** Aggregate statistics for the current state. */
  getStats(): ImportStats {
    return computeStats(this.state);
  }

  /** The source directory associated with this state. */
  getSourceDir(): string {
    return this.state.sourceDir;
  }

  /**
   * Return the checksum index entry if a byte-identical file was already
   * uploaded (in this or a previous run).
   *
   * @param checksum - SHA-256 hex checksum.
   */
  findUploadedByChecksum(checksum: string): ChecksumEntry | undefined {
    return this.state.uploadedChecksums[checksum];
  }

  /**
   * Register scanned files, creating `pending` records for new files while
   * preserving the status of files already tracked.
   *
   * @param files - The scanned files to register.
   * @returns The number of newly-added records.
   */
  registerFiles(files: ScannedFile[]): number {
    let added = 0;
    for (const file of files) {
      const existing = this.state.records[file.filePath];
      if (existing) {
        existing.fileName = file.fileName;
        existing.size = file.size;
        existing.mtimeMs = file.mtimeMs;
        existing.dataType = file.dataType;
      } else {
        this.state.records[file.filePath] = {
          filePath: file.filePath,
          fileName: file.fileName,
          size: file.size,
          mtimeMs: file.mtimeMs,
          checksum: '',
          dataType: file.dataType,
          status: 'pending',
          attempts: 0,
        };
        added += 1;
      }
    }
    this.markDirty();
    return added;
  }

  /**
   * Records still needing work: pending, interrupted (`uploading`), and
   * optionally previously-failed records when retrying.
   *
   * @param options - Whether to include failed records.
   */
  getWorkQueue(options: { includeFailed?: boolean } = {}): FileRecord[] {
    return this.getRecords().filter((record) => {
      if (record.status === 'pending' || record.status === 'uploading') {
        return true;
      }
      return options.includeFailed === true && record.status === 'failed';
    });
  }

  /** Store the computed checksum for a file. */
  setChecksum(filePath: string, checksum: string): void {
    this.update(filePath, (record) => {
      record.checksum = checksum;
    });
  }

  /** Persist the upload id for a file as soon as the upload is created. */
  setUploadId(filePath: string, uploadId: number): void {
    this.update(filePath, (record) => {
      record.uploadId = uploadId;
    });
  }

  /** Mark a record as actively uploading and stamp its start time. */
  markStarted(filePath: string): void {
    this.update(filePath, (record) => {
      record.status = 'uploading';
      record.startedAt = record.startedAt ?? this.timestamp();
      record.error = undefined;
    });
  }

  /** Increment and return the attempt counter for a record. */
  incrementAttempt(filePath: string): number {
    let attempts = 0;
    this.update(filePath, (record) => {
      record.attempts += 1;
      attempts = record.attempts;
    });
    return attempts;
  }

  /** Mark a record as successfully uploaded and index its checksum. */
  markUploaded(filePath: string, result: { uploadId?: number; activityId?: number }): void {
    const completedAt = this.timestamp();
    this.update(filePath, (record) => {
      record.status = 'uploaded';
      record.uploadId = result.uploadId;
      record.activityId = result.activityId;
      record.completedAt = completedAt;
      record.error = undefined;
      this.indexChecksum(record, completedAt);
    });
    this.state.lastProcessedPath = filePath;
  }

  /** Mark a record as a duplicate of an existing activity. */
  markDuplicate(filePath: string, result: { uploadId?: number; activityId?: number } = {}): void {
    const completedAt = this.timestamp();
    this.update(filePath, (record) => {
      record.status = 'duplicate';
      record.uploadId = result.uploadId ?? record.uploadId;
      record.activityId = result.activityId ?? record.activityId;
      record.completedAt = completedAt;
      this.indexChecksum(record, completedAt);
    });
    this.state.lastProcessedPath = filePath;
  }

  /** Mark a record as failed with an error message. */
  markFailed(filePath: string, error: string): void {
    this.update(filePath, (record) => {
      record.status = 'failed';
      record.error = error;
      record.completedAt = this.timestamp();
    });
    this.state.lastProcessedPath = filePath;
  }

  /** Mark a record as skipped (e.g. pre-detected duplicate) with a reason. */
  markSkipped(filePath: string, reason: string): void {
    this.update(filePath, (record) => {
      record.status = 'skipped';
      record.error = reason;
      record.completedAt = this.timestamp();
    });
    this.state.lastProcessedPath = filePath;
  }

  /** Whether a record is in a terminal successful state. */
  isDone(filePath: string): boolean {
    const record = this.state.records[filePath];
    return record ? DONE_STATUSES.has(record.status) : false;
  }

  /**
   * Force an immediate, complete persist of state and (if configured) the CSV
   * log. Call at checkpoints and before exit.
   */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.dirty = true;
    await this.doSave();
    if (this.options.csvLogger) {
      await this.options.csvLogger.write(this.getRecords());
    }
  }

  /** Flush then release backend resources. */
  async close(): Promise<void> {
    await this.flush();
    await this.backend.close();
  }

  private indexChecksum(record: FileRecord, completedAt: string): void {
    if (record.checksum) {
      this.state.uploadedChecksums[record.checksum] = {
        activityId: record.activityId,
        filePath: record.filePath,
        completedAt,
      };
    }
  }

  private update(filePath: string, mutate: (record: FileRecord) => void): void {
    const record = this.state.records[filePath];
    if (!record) {
      throw new Error(`No record found for path: ${filePath}`);
    }
    mutate(record);
    this.markDirty();
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  private markDirty(): void {
    this.dirty = true;
    if (this.saveTimer || this.writing) {
      return;
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.doSave();
    }, this.minIntervalMs);
    this.saveTimer.unref?.();
  }

  private async doSave(): Promise<void> {
    if (this.writing) {
      return;
    }
    this.writing = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        this.state.updatedAt = this.timestamp();
        await this.backend.save(this.state);
      }
    } finally {
      this.writing = false;
    }
  }
}
