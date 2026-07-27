import { computeFileChecksum, readJson, writeJsonAtomic } from '../utils/fs.js';

interface CacheEntry {
  mtimeMs: number;
  size: number;
  checksum: string;
}

/**
 * Disk-backed cache mapping file path + (mtime, size) to a SHA-256 checksum,
 * so unchanged files are not re-hashed on subsequent runs. This makes resume
 * and duplicate detection fast even for very large trees.
 */
export class ChecksumCache {
  private entries: Record<string, CacheEntry> = {};
  private dirty = false;

  constructor(private readonly cachePath: string) {}

  /** Load the cache from disk (no-op if the file does not exist). */
  async load(): Promise<void> {
    this.entries = await readJson<Record<string, CacheEntry>>(this.cachePath, {});
  }

  /**
   * Return the checksum for a file, using the cache when the file's mtime and
   * size are unchanged, otherwise recomputing and updating the cache.
   *
   * @param filePath - Absolute file path.
   * @param mtimeMs - File modification time in ms.
   * @param size - File size in bytes.
   * @returns The file's SHA-256 hex checksum.
   */
  async getChecksum(filePath: string, mtimeMs: number, size: number): Promise<string> {
    const cached = this.entries[filePath];
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      return cached.checksum;
    }
    const checksum = await computeFileChecksum(filePath);
    this.entries[filePath] = { mtimeMs, size, checksum };
    this.dirty = true;
    return checksum;
  }

  /** Persist the cache to disk if it has changed since the last flush. */
  async flush(): Promise<void> {
    if (!this.dirty) {
      return;
    }
    await writeJsonAtomic(this.cachePath, this.entries);
    this.dirty = false;
  }
}
