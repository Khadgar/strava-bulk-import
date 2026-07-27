import type { Services } from '../context.js';
import { createStateBackend } from '../../state/backend.js';
import { computeStats } from '../../state/state-manager.js';
import { getDefaultStatePath } from '../../config/paths.js';
import { color, printSummary } from '../progress.js';
import { formatDuration } from '../../utils/time.js';

/** Options for the `status` command. */
export interface StatusOptions {
  /** Path to the state file. Defaults to `./state.json`. */
  stateFile?: string;
  /** Use the SQLite backend. */
  sqlite?: boolean;
}

/**
 * `status` command: report authentication status and the progress recorded in
 * the state file, without contacting the Strava API.
 *
 * @param services - The wired service container.
 * @param options - {@link StatusOptions}.
 */
export async function runStatus(services: Services, options: StatusOptions): Promise<void> {
  await reportAuth(services);
  await reportState(services, options);
}

async function reportAuth(services: Services): Promise<void> {
  const tokens = await services.tokenStore.load();
  if (!tokens) {
    services.logger.info(color.yellow('Auth: not logged in. Run "strava-import login".'));
    return;
  }
  const secondsLeft = tokens.expiresAt - Math.floor(Date.now() / 1000);
  const expiry =
    secondsLeft > 0
      ? `valid for ${formatDuration(secondsLeft * 1000)}`
      : 'expired (will auto-refresh)';
  const who = tokens.athleteId ? `athlete ${tokens.athleteId}` : 'authenticated';
  services.logger.info(color.green(`Auth: ${who}, access token ${expiry}.`));
}

async function reportState(services: Services, options: StatusOptions): Promise<void> {
  const statePath = options.stateFile ?? getDefaultStatePath();
  const backend = await createStateBackend(options.sqlite ? 'sqlite' : 'json', { statePath });
  try {
    const state = await backend.load();
    if (!state) {
      services.logger.info(`State: none found at ${statePath}.`);
      return;
    }
    printSummary(computeStats(state), {
      source: state.sourceDir,
      updated: state.updatedAt,
      last: state.lastProcessedPath ?? '(none)',
      state: statePath,
    });
  } finally {
    await backend.close();
  }
}
