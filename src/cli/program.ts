import { Command } from 'commander';
import { createServices } from './context.js';
import { getVersion } from './version.js';
import { buildImportOptions, type RawImportOptions } from './options.js';
import { runLogin } from './commands/login.js';
import { runLogout } from './commands/logout.js';
import { runStatus } from './commands/status.js';
import { runResume } from './commands/resume.js';
import { defaultLogFile, defaultStateFile, executeImport } from './commands/upload.js';

/**
 * Build the fully-configured Commander program with all commands and options.
 *
 * @returns The root {@link Command}.
 */
export function buildProgram(): Command {
  const program = new Command();
  program
    .name('strava-import')
    .description('Bulk-import GPX, TCX and FIT files into Strava with maximum reliability.')
    .version(getVersion(), '-V, --version', 'output the version number')
    .option('-v, --verbose', 'enable verbose (debug) logging');

  registerLogin(program);
  registerUpload(program);
  registerResume(program);
  registerStatus(program);
  registerLogout(program);

  return program;
}

function registerLogin(program: Command): void {
  program
    .command('login')
    .description('Authenticate with Strava via OAuth2 and store tokens.')
    .action(async () => {
      const services = createServices({ verbose: isVerbose(program) });
      await runLogin(services);
    });
}

function registerUpload(program: Command): void {
  const command = program
    .command('upload')
    .argument('<dir>', 'directory containing activity files')
    .description('Scan a directory and upload all activities to Strava.');
  addImportOptions(command).action(async (dir: string, raw: RawImportOptions) => {
    const { services, options } = setupImport(program, raw);
    process.exitCode = await executeImport(services, dir, options);
  });
}

function registerResume(program: Command): void {
  const command = program
    .command('resume')
    .argument('[dir]', 'directory to resume (defaults to the stored source directory)')
    .description('Resume a previously-interrupted import, retrying failures.');
  addImportOptions(command).action(async (dir: string | undefined, raw: RawImportOptions) => {
    const { services, options } = setupImport(program, raw);
    process.exitCode = await runResume(services, dir, options);
  });
}

function registerStatus(program: Command): void {
  program
    .command('status')
    .description('Show authentication and import status (offline).')
    .option('--state-file <path>', 'path to the JSON state file', defaultStateFile())
    .option('--sqlite', 'use the SQLite state backend', false)
    .action(async (raw: { stateFile?: string; sqlite?: boolean }) => {
      const services = createServices({ verbose: isVerbose(program) });
      await runStatus(services, { stateFile: raw.stateFile, sqlite: raw.sqlite === true });
    });
}

function registerLogout(program: Command): void {
  program
    .command('logout')
    .description('Remove stored Strava credentials.')
    .option('--revoke', 'also revoke the tokens with Strava (deauthorize)', false)
    .action(async (raw: { revoke?: boolean }) => {
      const services = createServices({ verbose: isVerbose(program) });
      await runLogout(services, { revoke: raw.revoke === true });
    });
}

/** Attach the shared set of import options to a command. */
function addImportOptions(command: Command): Command {
  return command
    .option('--no-recursive', 'do not recurse into sub-directories')
    .option('-c, --concurrency <n>', 'number of concurrent uploads', '4')
    .option('--retry <n>', 'retries per file for transient failures', '4')
    .option('--dry-run', 'scan and report actions without uploading', false)
    .option('--no-skip-duplicates', 'upload even if identical content was already uploaded')
    .option('-e, --extensions <list>', 'comma-separated subset of: gpx,tcx,fit')
    .option('--match <glob>', 'only import files matching this glob')
    .option('--newer-than <when>', 'only import files newer than a date or age (e.g. 7d, 12h)')
    .option('--state-file <path>', 'path to the JSON state file', defaultStateFile())
    .option('--log-file <path>', 'path to the CSV upload log', defaultLogFile())
    .option('--sqlite', 'use the optional SQLite state backend', false)
    .option('--upload-delay <ms>', 'extra delay inserted after each upload', '0')
    .option('--poll-interval <ms>', 'delay between upload status polls', '2000')
    .option('--no-progress', 'disable the live progress bar');
}

function isVerbose(program: Command): boolean {
  return program.opts().verbose === true;
}

/** Resolve services and options for an import command from raw flags. */
function setupImport(
  program: Command,
  raw: RawImportOptions,
): { services: ReturnType<typeof createServices>; options: ReturnType<typeof buildImportOptions> } {
  const verbose = isVerbose(program) || raw.verbose === true;
  const progress = raw.progress !== false && !verbose && process.stdout.isTTY === true;
  const services = createServices({ verbose, quietConsole: progress });
  const options = buildImportOptions(raw, { verbose, progress });
  return { services, options };
}
