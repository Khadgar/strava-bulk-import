import type { Services } from '../context.js';

/** Options for the `logout` command. */
export interface LogoutOptions {
  /** Also revoke the tokens server-side (deauthorize with Strava). */
  revoke?: boolean;
}

/**
 * `logout` command: remove stored credentials. With `revoke`, first invalidate
 * the tokens with Strava (best-effort) so the app is removed from the athlete's
 * connected apps.
 *
 * @param services - The wired service container.
 * @param options - {@link LogoutOptions}.
 */
export async function runLogout(services: Services, options: LogoutOptions = {}): Promise<void> {
  const existed = await services.tokenStore.exists();
  const canRevoke = Boolean(services.config.clientId && services.config.clientSecret);
  if (options.revoke && !canRevoke) {
    services.logger.warn(
      'Cannot revoke without STRAVA_CLIENT_ID/STRAVA_CLIENT_SECRET; removing local tokens only.',
    );
  }
  await services.authManager.logout({ revoke: options.revoke === true && canRevoke });
  services.logger.info(
    existed
      ? 'Logged out — stored credentials removed.'
      : 'No stored credentials found; nothing to remove.',
  );
}
