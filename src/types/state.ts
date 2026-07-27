import type { UploadDataType } from './strava.js';

/** Lifecycle status of a single file within an import run. */
export type UploadStatus =
  'pending' | 'uploading' | 'uploaded' | 'duplicate' | 'failed' | 'skipped';

/** Persistent record describing one discovered activity file. */
export interface FileRecord {
  /** Absolute, normalized path to the source file. */
  filePath: string;
  /** Base file name (with extension). */
  fileName: string;
  /** Size in bytes at scan time. */
  size: number;
  /** File modification time in epoch ms (for checksum-cache validation). */
  mtimeMs?: number;
  /** SHA-256 checksum of the file contents (hex). */
  checksum: string;
  /** Strava upload `data_type` inferred from the extension. */
  dataType: UploadDataType;
  /** Current status of this file. */
  status: UploadStatus;
  /** Strava upload id, once the file has been submitted. */
  uploadId?: number;
  /** Strava activity id, once processing completes. */
  activityId?: number;
  /** Last error message, if the file failed. */
  error?: string;
  /** Number of upload attempts made so far. */
  attempts: number;
  /** ISO timestamp when processing started. */
  startedAt?: string;
  /** ISO timestamp when processing completed (success, dup, or failure). */
  completedAt?: string;
}

/** Aggregate counters describing the progress of an import run. */
export interface ImportStats {
  total: number;
  uploaded: number;
  duplicates: number;
  failed: number;
  skipped: number;
  pending: number;
  retries: number;
}

/** Full persisted state, serialized to `state.json`. */
export interface ImportState {
  /** Schema version, to allow forward-compatible migrations. */
  version: number;
  /** ISO timestamp when the run was first created. */
  createdAt: string;
  /** ISO timestamp of the most recent update. */
  updatedAt: string;
  /** Absolute path of the source directory being imported. */
  sourceDir: string;
  /** Records keyed by absolute file path. */
  records: Record<string, FileRecord>;
  /**
   * Index of content checksums already uploaded (in this or previous runs),
   * enabling instant skip of byte-identical files.
   */
  uploadedChecksums: Record<string, ChecksumEntry>;
  /** Absolute path of the last file that reached a terminal state. */
  lastProcessedPath?: string;
}

/** Value stored in the uploaded-checksum index. */
export interface ChecksumEntry {
  activityId?: number;
  filePath: string;
  completedAt: string;
}

/** Backend used to persist {@link ImportState}. */
export type StateBackendKind = 'json' | 'sqlite';
