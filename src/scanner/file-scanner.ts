import fs from 'node:fs/promises';
import path from 'node:path';
import fg, { type Entry } from 'fast-glob';
import type { SupportedExtension, UploadDataType } from '../types/strava.js';

/** A file discovered by {@link scanFiles}. */
export interface ScannedFile {
  /** Absolute, normalized path. */
  filePath: string;
  /** Base file name including extension. */
  fileName: string;
  /** Size in bytes. */
  size: number;
  /** Modification time in epoch ms. */
  mtimeMs: number;
  /** Detected extension key (e.g. `gpx`, `fit.gz`). */
  extension: SupportedExtension;
  /** Strava `data_type` inferred from the extension. */
  dataType: UploadDataType;
}

/** Options controlling {@link scanFiles}. */
export interface ScanOptions {
  /** Recurse into sub-directories. Default true. */
  recursive?: boolean;
  /** Restrict to a subset of base extensions (`gpx`, `tcx`, `fit`). */
  extensions?: string[];
  /** Extra glob to further filter candidates (relative to the source dir). */
  match?: string;
  /** Only include files modified strictly after this date. */
  newerThan?: Date;
  /** Follow symbolic links. Default false. */
  followSymlinks?: boolean;
}

const BASE_EXTENSIONS: readonly UploadDataType[] = ['gpx', 'tcx', 'fit'];

/**
 * Map a file name to the Strava upload `data_type`, or undefined when the file
 * is not a supported activity file. Recognizes `.gpx`, `.tcx`, `.fit` and their
 * gzip-compressed `.gz` variants (case-insensitive).
 *
 * @param fileName - File name or path.
 * @returns The {@link UploadDataType}, or undefined if unsupported.
 */
export function inferDataType(fileName: string): UploadDataType | undefined {
  const lower = fileName.toLowerCase();
  const suffixes: UploadDataType[] = ['gpx.gz', 'tcx.gz', 'fit.gz', 'gpx', 'tcx', 'fit'];
  for (const suffix of suffixes) {
    if (lower.endsWith(`.${suffix}`)) {
      return suffix;
    }
  }
  return undefined;
}

/**
 * Normalize a user-supplied extension list to a validated set of base types.
 *
 * @param input - Raw extension tokens (e.g. `['gpx', '.FIT']`).
 * @returns The validated base extensions, defaulting to all supported types.
 * @throws If tokens are provided but none are valid.
 */
export function normalizeExtensions(input?: string[]): UploadDataType[] {
  if (!input || input.length === 0) {
    return [...BASE_EXTENSIONS];
  }
  const normalized = new Set<UploadDataType>();
  for (const raw of input) {
    const token = raw.trim().toLowerCase().replace(/^\./, '').replace(/\.gz$/, '');
    if ((BASE_EXTENSIONS as readonly string[]).includes(token)) {
      normalized.add(token as UploadDataType);
    }
  }
  if (normalized.size === 0) {
    throw new Error(
      `No supported extensions in [${input.join(', ')}]. Supported: ${BASE_EXTENSIONS.join(', ')}.`,
    );
  }
  return [...normalized];
}

/**
 * Recursively scan a directory for supported activity files, applying optional
 * extension, glob and modification-time filters. Results are sorted by path for
 * deterministic, resumable ordering.
 *
 * @param sourceDir - Directory to scan.
 * @param options - {@link ScanOptions}.
 * @returns The discovered {@link ScannedFile} entries.
 * @throws If the source directory does not exist or is not a directory.
 */
export async function scanFiles(
  sourceDir: string,
  options: ScanOptions = {},
): Promise<ScannedFile[]> {
  const absDir = path.resolve(sourceDir);
  await assertDirectory(absDir);

  const bases = normalizeExtensions(options.extensions);
  const patterns = buildPatterns(bases, options);
  const entries = (await fg(patterns, {
    cwd: absDir,
    absolute: true,
    onlyFiles: true,
    unique: true,
    dot: false,
    caseSensitiveMatch: false,
    followSymbolicLinks: options.followSymlinks ?? false,
    stats: true,
    suppressErrors: true,
  })) as unknown as Entry[];

  const newerThanMs = options.newerThan?.getTime();
  const files: ScannedFile[] = [];
  for (const entry of entries) {
    const dataType = inferDataType(entry.name);
    if (!dataType) {
      continue;
    }
    const stats = entry.stats;
    const mtimeMs = stats?.mtimeMs ?? 0;
    if (newerThanMs !== undefined && mtimeMs <= newerThanMs) {
      continue;
    }
    files.push({
      filePath: path.normalize(entry.path),
      fileName: entry.name,
      size: stats?.size ?? 0,
      mtimeMs,
      extension: dataType,
      dataType,
    });
  }
  files.sort((a, b) => a.filePath.localeCompare(b.filePath));
  return files;
}

function buildPatterns(bases: UploadDataType[], options: ScanOptions): string[] {
  if (options.match) {
    return [options.match];
  }
  const recursive = options.recursive ?? true;
  const prefix = recursive ? '**/*' : '*';
  return bases.flatMap((base) => [`${prefix}.${base}`, `${prefix}.${base}.gz`]);
}

async function assertDirectory(dir: string): Promise<void> {
  let stats;
  try {
    stats = await fs.stat(dir);
  } catch {
    throw new Error(`Source directory does not exist: ${dir}`);
  }
  if (!stats.isDirectory()) {
    throw new Error(`Source path is not a directory: ${dir}`);
  }
}
