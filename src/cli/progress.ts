import cliProgress from 'cli-progress';
import type { ImportStats } from '../types/state.js';
import type { ProgressSnapshot } from '../uploader/upload-engine.js';
import { formatDuration } from '../utils/time.js';

/** Minimal ANSI color helpers (avoids an extra dependency). */
export const color = {
  reset: (s: string) => `\x1b[0m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
};

/**
 * Wraps a `cli-progress` bar and renders live import progress from
 * {@link ProgressSnapshot} updates. A no-op when disabled (e.g. non-TTY).
 */
export class ProgressReporter {
  private bar?: cliProgress.SingleBar;

  constructor(private readonly enabled: boolean) {}

  /**
   * Start the progress bar.
   *
   * @param total - Total number of files.
   * @param initialProcessed - Already-processed count (for resume).
   */
  start(total: number, initialProcessed = 0): void {
    if (!this.enabled || total <= 0) {
      return;
    }
    this.bar = new cliProgress.SingleBar(
      {
        format: `  {bar} {value}/{total} | ${color.green('↑{uploaded}')} ${color.yellow('={duplicates}')} ${color.red('✗{failed}')} ${color.dim('↻{retries}')} | ETA {etaHuman}`,
        barCompleteChar: '\u2588',
        barIncompleteChar: '\u2591',
        hideCursor: true,
        clearOnComplete: false,
      },
      cliProgress.Presets.shades_classic,
    );
    this.bar.start(total, initialProcessed, emptyPayload());
  }

  /**
   * Update the bar from a progress snapshot.
   *
   * @param snapshot - The latest {@link ProgressSnapshot}.
   */
  update(snapshot: ProgressSnapshot): void {
    this.bar?.update(snapshot.processed, {
      uploaded: snapshot.uploaded,
      duplicates: snapshot.duplicates,
      failed: snapshot.failed,
      retries: snapshot.retries,
      etaHuman: formatDuration(snapshot.etaMs),
    });
  }

  /** Stop and finalize the bar. */
  stop(): void {
    this.bar?.stop();
    this.bar = undefined;
  }
}

function emptyPayload(): Record<string, string | number> {
  return { uploaded: 0, duplicates: 0, failed: 0, retries: 0, etaHuman: '--:--:--' };
}

/**
 * Render a formatted statistics summary block to stdout.
 *
 * @param stats - Aggregate {@link ImportStats}.
 * @param extra - Optional labeled extra lines (e.g. file paths, elapsed time).
 */
export function printSummary(stats: ImportStats, extra: Record<string, string> = {}): void {
  const lines = [
    color.bold('\nImport summary'),
    `  Total       ${stats.total}`,
    `  ${color.green('Uploaded')}    ${stats.uploaded}`,
    `  ${color.yellow('Duplicates')}  ${stats.duplicates}`,
    `  Skipped     ${stats.skipped}`,
    `  ${color.red('Failed')}      ${stats.failed}`,
    `  Pending     ${stats.pending}`,
    `  Retries     ${stats.retries}`,
  ];
  for (const [key, value] of Object.entries(extra)) {
    lines.push(`  ${color.dim(key.padEnd(11))} ${value}`);
  }
  console.log(lines.join('\n'));
}
