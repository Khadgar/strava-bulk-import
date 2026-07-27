import os from 'node:os';
import path from 'node:path';

/**
 * Resolve the root directory where the CLI stores tokens, logs and other
 * runtime data. Honors the `STRAVA_IMPORT_HOME` override, otherwise defaults
 * to `~/.strava-bulk-import`.
 *
 * @param env - Environment map to read overrides from (defaults to process.env).
 * @returns Absolute path to the home directory.
 */
export function getHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.STRAVA_IMPORT_HOME?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), '.strava-bulk-import');
}

/**
 * Absolute path to the persisted OAuth token file.
 *
 * @param homeDir - The CLI home directory.
 */
export function getTokensPath(homeDir: string): string {
  return path.join(homeDir, 'tokens.json');
}

/**
 * Absolute path to the directory holding Winston log files.
 *
 * @param homeDir - The CLI home directory.
 */
export function getLogsDir(homeDir: string): string {
  return path.join(homeDir, 'logs');
}

/** Default file name used for JSON state when none is supplied. */
export const DEFAULT_STATE_FILENAME = 'state.json';

/** Default file name used for the CSV upload log when none is supplied. */
export const DEFAULT_CSV_FILENAME = 'upload_log.csv';

/**
 * Resolve the default state file path for a given working directory.
 *
 * @param cwd - Directory the command was invoked from.
 */
export function getDefaultStatePath(cwd: string = process.cwd()): string {
  return path.join(cwd, DEFAULT_STATE_FILENAME);
}

/**
 * Resolve the default CSV log path for a given working directory.
 *
 * @param cwd - Directory the command was invoked from.
 */
export function getDefaultCsvPath(cwd: string = process.cwd()): string {
  return path.join(cwd, DEFAULT_CSV_FILENAME);
}
