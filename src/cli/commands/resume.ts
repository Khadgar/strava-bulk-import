import type { Services } from '../context.js';
import { createStateBackend } from '../../state/backend.js';
import { executeImport, type ImportCommandOptions } from './upload.js';
import { color } from '../progress.js';

/**
 * `resume` command: continue a previously-interrupted import. When no directory
 * is given, the source directory is recovered from the state file.
 *
 * @param services - The wired service container.
 * @param dir - Optional explicit source directory.
 * @param options - Resolved import options (with `retryFailed` forced on).
 * @returns Process exit code.
 */
export async function runResume(
  services: Services,
  dir: string | undefined,
  options: ImportCommandOptions,
): Promise<number> {
  const sourceDir = dir ?? (await recoverSourceDir(services, options));
  if (!sourceDir) {
    return 1;
  }
  console.log(color.cyan(`Resuming import from ${sourceDir}`));
  return executeImport(services, sourceDir, { ...options, retryFailed: true });
}

async function recoverSourceDir(
  services: Services,
  options: ImportCommandOptions,
): Promise<string | undefined> {
  const backend = await createStateBackend(options.sqlite ? 'sqlite' : 'json', {
    statePath: options.stateFile,
  });
  try {
    const state = await backend.load();
    if (!state) {
      services.logger.error(
        `No state file found at ${options.stateFile}. Nothing to resume — run "upload <dir>" first.`,
      );
      return undefined;
    }
    return state.sourceDir;
  } finally {
    await backend.close();
  }
}
