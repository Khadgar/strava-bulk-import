import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Ensure that a directory exists, creating parent directories as needed.
 *
 * @param dir - Absolute or relative directory path.
 */
export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

/**
 * Atomically write JSON to disk by writing to a temp file then renaming it.
 * Prevents partially-written/corrupt files if the process is killed mid-write.
 *
 * @param filePath - Destination file path.
 * @param value - Serializable value to persist.
 */
export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  await fs.writeFile(tmp, payload, 'utf8');
  await fs.rename(tmp, filePath);
}

/**
 * Read and parse a JSON file, returning a fallback when the file is missing.
 *
 * @param filePath - Source file path.
 * @param fallback - Value returned when the file does not exist.
 * @returns The parsed value, or the fallback if the file is absent.
 * @throws If the file exists but contains invalid JSON.
 */
export async function readJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (error) {
    if (isNotFound(error)) {
      return fallback;
    }
    throw error;
  }
}

/**
 * Determine whether a path exists on disk.
 *
 * @param filePath - Path to test.
 */
export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Compute the SHA-256 checksum of a file's contents, streaming to keep memory
 * usage constant regardless of file size.
 *
 * @param filePath - File to hash.
 * @returns Lower-case hex digest.
 */
export function computeFileChecksum(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** Type guard for Node.js "file not found" errors. */
export function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}
