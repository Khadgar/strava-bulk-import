import path from 'node:path';
import type { ImportCommandOptions } from './commands/upload.js';

/** Raw option bag as produced by Commander for import commands. */
export interface RawImportOptions {
  recursive?: boolean;
  concurrency?: string;
  dryRun?: boolean;
  retry?: string;
  skipDuplicates?: boolean;
  extensions?: string;
  match?: string;
  newerThan?: string;
  stateFile?: string;
  logFile?: string;
  sqlite?: boolean;
  uploadDelay?: string;
  pollInterval?: string;
  progress?: boolean;
  verbose?: boolean;
}

/**
 * Parse a required positive integer CLI option.
 *
 * @param value - Raw string value.
 * @param flag - The flag name, for error messages.
 * @throws If the value is not an integer >= 1.
 */
export function parsePositiveInt(value: string | undefined, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`Invalid value for ${flag}: "${value}". Expected an integer >= 1.`);
  }
  return n;
}

/**
 * Parse a non-negative integer CLI option.
 *
 * @param value - Raw string value.
 * @param flag - The flag name, for error messages.
 * @throws If the value is not an integer >= 0.
 */
export function parseNonNegativeInt(value: string | undefined, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`Invalid value for ${flag}: "${value}". Expected an integer >= 0.`);
  }
  return n;
}

/**
 * Split a comma-separated extension list (e.g. `gpx,fit`) into tokens.
 *
 * @param value - Raw comma-separated string.
 * @returns The tokens, or undefined when not provided.
 */
export function parseExtensions(value: string | undefined): string[] | undefined {
  if (!value) {
    return undefined;
  }
  const tokens = value
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  return tokens.length > 0 ? tokens : undefined;
}

const AGE_PATTERN = /^(\d+)\s*([smhd])$/i;
const UNIT_MS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/**
 * Parse a `--newer-than` value as either a relative age (`7d`, `12h`, `30m`,
 * `45s`) or an absolute date string.
 *
 * @param value - Raw value.
 * @returns The resulting {@link Date}, or undefined when not provided.
 * @throws If the value cannot be parsed.
 */
export function parseNewerThan(value: string | undefined): Date | undefined {
  if (!value) {
    return undefined;
  }
  const match = AGE_PATTERN.exec(value.trim());
  if (match) {
    const amount = Number(match[1]);
    const unitMs = UNIT_MS[match[2].toLowerCase()];
    return new Date(Date.now() - amount * unitMs);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid value for --newer-than: "${value}". Use a date or age like 7d/12h.`);
  }
  return date;
}

/**
 * Convert raw Commander options into fully-resolved {@link ImportCommandOptions}.
 *
 * @param raw - Raw option bag.
 * @param computed - Values derived from global flags/terminal (progress, verbose).
 * @returns The resolved options.
 */
export function buildImportOptions(
  raw: RawImportOptions,
  computed: { progress: boolean; verbose: boolean },
): ImportCommandOptions {
  return {
    recursive: raw.recursive !== false,
    concurrency: parsePositiveInt(raw.concurrency ?? '4', '--concurrency'),
    dryRun: raw.dryRun === true,
    retries: parseNonNegativeInt(raw.retry ?? '4', '--retry'),
    skipDuplicates: raw.skipDuplicates !== false,
    retryFailed: true,
    extensions: parseExtensions(raw.extensions),
    match: raw.match,
    newerThan: parseNewerThan(raw.newerThan),
    stateFile: path.resolve(raw.stateFile ?? 'state.json'),
    logFile: path.resolve(raw.logFile ?? 'upload_log.csv'),
    sqlite: raw.sqlite === true,
    uploadDelayMs: parseNonNegativeInt(raw.uploadDelay ?? '0', '--upload-delay'),
    pollIntervalMs: parsePositiveInt(raw.pollInterval ?? '2000', '--poll-interval'),
    progress: computed.progress,
    verbose: computed.verbose,
  };
}
