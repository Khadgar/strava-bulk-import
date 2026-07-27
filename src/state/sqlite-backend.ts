import type { Database as BetterSqlite3Database } from 'better-sqlite3';
import type { ChecksumEntry, FileRecord, ImportState, UploadStatus } from '../types/state.js';
import type { UploadDataType } from '../types/strava.js';
import type { StateBackend } from './backend.js';
import { STATE_VERSION } from './state-manager.js';

interface RecordRow {
  filePath: string;
  fileName: string;
  size: number;
  checksum: string;
  dataType: string;
  status: string;
  uploadId: number | null;
  activityId: number | null;
  error: string | null;
  attempts: number;
  startedAt: string | null;
  completedAt: string | null;
}

/**
 * Optional SQLite-backed {@link StateBackend}, suitable for very large imports
 * where a single JSON file becomes unwieldy. Requires the optional
 * `better-sqlite3` dependency.
 */
export class SqliteStateBackend implements StateBackend {
  private constructor(private readonly db: BetterSqlite3Database) {}

  /**
   * Open (or create) the SQLite database at the given path and ensure the
   * schema exists.
   *
   * @param dbPath - Path to the SQLite database file.
   * @returns A ready {@link SqliteStateBackend}.
   * @throws A helpful error if `better-sqlite3` is not installed.
   */
  static async create(dbPath: string): Promise<SqliteStateBackend> {
    const Database = await loadDriver();
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.exec(SCHEMA_SQL);
    return new SqliteStateBackend(db);
  }

  /** @inheritDoc */
  async load(): Promise<ImportState | undefined> {
    const meta = this.readMeta();
    if (!meta.createdAt || !meta.sourceDir) {
      return undefined;
    }
    const rows = this.db.prepare('SELECT * FROM records').all() as RecordRow[];
    const records: Record<string, FileRecord> = {};
    for (const row of rows) {
      records[row.filePath] = rowToRecord(row);
    }
    const uploadedChecksums = this.readChecksums();
    return {
      version: Number(meta.version) || STATE_VERSION,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt ?? meta.createdAt,
      sourceDir: meta.sourceDir,
      lastProcessedPath: meta.lastProcessedPath || undefined,
      records,
      uploadedChecksums,
    };
  }

  /** @inheritDoc */
  async save(state: ImportState): Promise<void> {
    const upsertRecord = this.db.prepare(RECORD_UPSERT_SQL);
    const upsertChecksum = this.db.prepare(CHECKSUM_UPSERT_SQL);
    const upsertMeta = this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    const tx = this.db.transaction(() => {
      for (const [key, value] of Object.entries(this.metaEntries(state))) {
        upsertMeta.run(key, value);
      }
      for (const record of Object.values(state.records)) {
        upsertRecord.run(recordToRow(record));
      }
      for (const [checksum, entry] of Object.entries(state.uploadedChecksums)) {
        upsertChecksum.run(checksum, entry.activityId ?? null, entry.filePath, entry.completedAt);
      }
    });
    tx();
  }

  /** @inheritDoc */
  async close(): Promise<void> {
    this.db.close();
  }

  private metaEntries(state: ImportState): Record<string, string> {
    return {
      version: String(state.version),
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
      sourceDir: state.sourceDir,
      lastProcessedPath: state.lastProcessedPath ?? '',
    };
  }

  private readMeta(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM meta').all() as {
      key: string;
      value: string;
    }[];
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  private readChecksums(): Record<string, ChecksumEntry> {
    const rows = this.db.prepare('SELECT * FROM checksums').all() as {
      checksum: string;
      activityId: number | null;
      filePath: string;
      completedAt: string;
    }[];
    const result: Record<string, ChecksumEntry> = {};
    for (const row of rows) {
      result[row.checksum] = {
        activityId: row.activityId ?? undefined,
        filePath: row.filePath,
        completedAt: row.completedAt,
      };
    }
    return result;
  }
}

async function loadDriver(): Promise<new (path: string) => BetterSqlite3Database> {
  try {
    const mod = await import('better-sqlite3');
    return (mod.default ?? mod) as unknown as new (path: string) => BetterSqlite3Database;
  } catch {
    throw new Error(
      'The SQLite backend requires the optional "better-sqlite3" package, which was not ' +
        'available (it needs prebuilt binaries or a C/C++ build toolchain). Install it with ' +
        '"npm install better-sqlite3", or omit --sqlite to use the default JSON backend.',
    );
  }
}

function rowToRecord(row: RecordRow): FileRecord {
  return {
    filePath: row.filePath,
    fileName: row.fileName,
    size: row.size,
    checksum: row.checksum,
    dataType: row.dataType as UploadDataType,
    status: row.status as UploadStatus,
    uploadId: row.uploadId ?? undefined,
    activityId: row.activityId ?? undefined,
    error: row.error ?? undefined,
    attempts: row.attempts,
    startedAt: row.startedAt ?? undefined,
    completedAt: row.completedAt ?? undefined,
  };
}

function recordToRow(record: FileRecord): RecordRow {
  return {
    filePath: record.filePath,
    fileName: record.fileName,
    size: record.size,
    checksum: record.checksum,
    dataType: record.dataType,
    status: record.status,
    uploadId: record.uploadId ?? null,
    activityId: record.activityId ?? null,
    error: record.error ?? null,
    attempts: record.attempts,
    startedAt: record.startedAt ?? null,
    completedAt: record.completedAt ?? null,
  };
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS records (
  filePath TEXT PRIMARY KEY,
  fileName TEXT NOT NULL,
  size INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  dataType TEXT NOT NULL,
  status TEXT NOT NULL,
  uploadId INTEGER,
  activityId INTEGER,
  error TEXT,
  attempts INTEGER NOT NULL,
  startedAt TEXT,
  completedAt TEXT
);
CREATE TABLE IF NOT EXISTS checksums (
  checksum TEXT PRIMARY KEY,
  activityId INTEGER,
  filePath TEXT NOT NULL,
  completedAt TEXT NOT NULL
);
`;

const RECORD_UPSERT_SQL = `
INSERT OR REPLACE INTO records
  (filePath, fileName, size, checksum, dataType, status, uploadId, activityId, error, attempts, startedAt, completedAt)
VALUES
  (@filePath, @fileName, @size, @checksum, @dataType, @status, @uploadId, @activityId, @error, @attempts, @startedAt, @completedAt)
`;

const CHECKSUM_UPSERT_SQL = `
INSERT OR REPLACE INTO checksums (checksum, activityId, filePath, completedAt)
VALUES (?, ?, ?, ?)
`;
