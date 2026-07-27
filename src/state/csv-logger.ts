import { createObjectCsvWriter } from 'csv-writer';
import type { FileRecord } from '../types/state.js';
import { ensureDir } from '../utils/fs.js';
import path from 'node:path';

const CSV_HEADER = [
  { id: 'filename', title: 'filename' },
  { id: 'status', title: 'status' },
  { id: 'uploadId', title: 'uploadId' },
  { id: 'activityId', title: 'activityId' },
  { id: 'error', title: 'error' },
  { id: 'attempts', title: 'attempts' },
  { id: 'startedAt', title: 'startedAt' },
  { id: 'completedAt', title: 'completedAt' },
] as const;

/**
 * Writes the human-readable CSV upload log. The full log is rewritten from the
 * current record set, so it always reflects the latest state and never drifts.
 */
export class CsvLogger {
  constructor(private readonly csvPath: string) {}

  /** Absolute path to the CSV file. */
  getPath(): string {
    return this.csvPath;
  }

  /**
   * Write all records to the CSV log, overwriting any existing file.
   *
   * @param records - The records to serialize (order is preserved).
   */
  async write(records: FileRecord[]): Promise<void> {
    await ensureDir(path.dirname(this.csvPath));
    const writer = createObjectCsvWriter({ path: this.csvPath, header: [...CSV_HEADER] });
    await writer.writeRecords(records.map(toRow));
  }
}

function toRow(record: FileRecord): Record<string, string | number> {
  return {
    filename: record.fileName,
    status: record.status,
    uploadId: record.uploadId ?? '',
    activityId: record.activityId ?? '',
    error: record.error ?? '',
    attempts: record.attempts,
    startedAt: record.startedAt ?? '',
    completedAt: record.completedAt ?? '',
  };
}
