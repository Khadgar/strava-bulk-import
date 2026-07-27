import type { Services } from '../context.js';
import { requireOAuthCredentials } from '../../config/config.js';
import { color } from '../progress.js';

/**
 * `login` command: run the OAuth2 flow and persist tokens, then confirm the
 * authenticated athlete.
 *
 * @param services - The wired service container.
 */
export async function runLogin(services: Services): Promise<void> {
  requireOAuthCredentials(services.config);
  await services.authManager.login();
  try {
    const athlete = await services.createClient().getAthlete();
    const name =
      [athlete.firstname, athlete.lastname].filter(Boolean).join(' ') || athlete.username;
    services.logger.info(color.green(`Logged in as ${name ?? 'athlete'} (id ${athlete.id}).`));
  } catch (error) {
    services.logger.warn(
      `Authorized, but could not fetch athlete profile: ${describe(error)}. Tokens were stored.`,
    );
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
