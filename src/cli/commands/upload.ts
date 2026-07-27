import path from 'node:path';
import type { Services } from '../context.js';
import { requireOAuthCredentials } from '../../config/config.js';
import { getDefaultCsvPath, getDefaultStatePath } from '../../config/paths.js';
import { scanFiles } from '../../scanner/file-scanner.js';
import { ChecksumCache } from '../../scanner/checksum.js';
import { createStateBackend, type StateBackend } from '../../state/backend.js';
import { CsvLogger } from '../../state/csv-logger.js';
import { StateManager } from '../../state/state-manager.js';
import { UploadEngine } from '../../uploader/upload-engine.js';
import { formatDuration } from '../../utils/time.js';
import { ProgressReporter, color, printSummary } from '../progress.js';

/** Fully-resolved options for an import (upload/resume) run. */
export interface ImportCommandOptions {
  recursive: boolean;
  concurrency: number;
  dryRun: boolean;
  retries: number;
  skipDuplicates: boolean;
  retryFailed: boolean;
  extensions?: string[];
  match?: string;
  newerThan?: Date;
  stateFile: string;
  logFile: string;
  sqlite: boolean;
  uploadDelayMs: number;
  pollIntervalMs: number;
  progress: boolean;
  verbose: boolean;
}

/**
 * Core import routine shared by the `upload` and `resume` commands: scan,
 * register, upload with concurrency/retries, checkpoint, and summarize.
 *
 * @param services - The wired service container.
 * @param sourceDir - Directory to import from.
 * @param options - Resolved {@link ImportCommandOptions}.
 * @returns Process exit code (0 = success, 1 = some failures).
 */
export async function executeImport(
  services: Services,
  sourceDir: string,
  options: ImportCommandOptions,
): Promise<number> {
  if (!options.dryRun) {
    requireOAuthCredentials(services.config);
  }
  const absSource = path.resolve(sourceDir);

  console.log(color.cyan(`Scanning ${absSource} ...`));
  const files = await scanFiles(absSource, {
    recursive: options.recursive,
    extensions: options.extensions,
    match: options.match,
    newerThan: options.newerThan,
  });
  console.log(color.bold(`Found ${files.length} activit${files.length === 1 ? 'y' : 'ies'}.`));
  if (files.length === 0) {
    return 0;
  }

  const { backend, state, cache, csvLogger } = await prepareState(absSource, options);
  const added = state.registerFiles(files);
  services.logger.debug(`Registered ${added} new file(s); ${files.length} total scanned.`);
  await cache.load();

  return runEngine(services, { state, backend, cache, csvLogger, options });
}

async function prepareState(
  sourceDir: string,
  options: ImportCommandOptions,
): Promise<{
  backend: StateBackend;
  state: StateManager;
  cache: ChecksumCache;
  csvLogger: CsvLogger;
}> {
  const backend = await createStateBackend(options.sqlite ? 'sqlite' : 'json', {
    statePath: options.stateFile,
  });
  const csvLogger = new CsvLogger(options.logFile);
  const state = await StateManager.create(backend, { sourceDir, csvLogger });
  const cache = new ChecksumCache(`${options.stateFile}.checksums.json`);
  return { backend, state, cache, csvLogger };
}

async function runEngine(
  services: Services,
  ctx: {
    state: StateManager;
    backend: StateBackend;
    cache: ChecksumCache;
    csvLogger: CsvLogger;
    options: ImportCommandOptions;
  },
): Promise<number> {
  const { state, options } = ctx;
  const controller = new AbortController();
  const detachSignal = attachShutdownHandler(controller, services);
  const progress = new ProgressReporter(options.progress);

  const pre = state.getStats();
  const queueLen = state.getWorkQueue({ includeFailed: options.retryFailed }).length;
  progress.start(
    options.dryRun ? queueLen : pre.total,
    options.dryRun ? 0 : pre.uploaded + pre.duplicates + pre.failed + pre.skipped,
  );

  const engine = UploadEngine.build({
    state,
    client: services.createClient(),
    cache: ctx.cache,
    logger: services.logger,
    options: {
      concurrency: options.concurrency,
      retries: options.retries,
      skipDuplicates: options.skipDuplicates,
      retryFailed: options.retryFailed,
      dryRun: options.dryRun,
      uploadDelayMs: options.uploadDelayMs,
      pollIntervalMs: options.pollIntervalMs,
      signal: controller.signal,
      onProgress: (snapshot) => progress.update(snapshot),
    },
  });

  const startedAt = Date.now();
  try {
    const stats = await engine.run();
    stats.retries += engine.getRetryCount();
    progress.stop();
    reportOutcome(stats, controller.signal.aborted, startedAt, options);
    return stats.failed > 0 || controller.signal.aborted ? 1 : 0;
  } finally {
    progress.stop();
    detachSignal();
    await state.close();
  }
}

function reportOutcome(
  stats: ReturnType<StateManager['getStats']>,
  aborted: boolean,
  startedAt: number,
  options: ImportCommandOptions,
): void {
  printSummary(stats, {
    state: options.stateFile,
    log: options.logFile,
    elapsed: formatDuration(Date.now() - startedAt),
  });
  if (options.dryRun) {
    console.log(color.yellow('\nDry run — no files were uploaded.'));
  } else if (aborted) {
    console.log(color.yellow('\nInterrupted. Run "strava-import resume" to continue.'));
  } else if (stats.failed > 0) {
    console.log(color.red(`\n${stats.failed} file(s) failed. Re-run "resume" to retry them.`));
  } else {
    console.log(color.green('\nAll done.'));
  }
}

/**
 * Install a SIGINT handler enabling graceful (first press) then forced (second
 * press) shutdown. Returns a function to remove the handler.
 */
function attachShutdownHandler(controller: AbortController, services: Services): () => void {
  let count = 0;
  const handler = (): void => {
    count += 1;
    if (count === 1) {
      console.error(
        color.yellow('\nGraceful shutdown — finishing in-flight uploads (Ctrl+C again to force).'),
      );
      controller.abort();
    } else {
      console.error(color.red('Forced exit.'));
      process.exit(130);
    }
  };
  process.on('SIGINT', handler);
  services.logger.debug('SIGINT handler installed');
  return () => process.removeListener('SIGINT', handler);
}

/** Default state-file path for the current working directory. */
export function defaultStateFile(): string {
  return getDefaultStatePath();
}

/** Default CSV-log path for the current working directory. */
export function defaultLogFile(): string {
  return getDefaultCsvPath();
}
