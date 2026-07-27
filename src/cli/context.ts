import { AuthManager } from '../auth/auth-manager.js';
import { OAuthClient } from '../auth/oauth-client.js';
import { TokenStore } from '../auth/token-store.js';
import { RateLimiter } from '../api/rate-limiter.js';
import { StravaClient } from '../api/strava-client.js';
import { loadConfig, type AppConfig } from '../config/config.js';
import { getTokensPath } from '../config/paths.js';
import { createLogger, type Logger } from '../logging/logger.js';

/** Shared, dependency-injected services used by CLI commands. */
export interface Services {
  config: AppConfig;
  logger: Logger;
  tokenStore: TokenStore;
  authManager: AuthManager;
  rateLimiter: RateLimiter;
  /** Build an authenticated API client sharing the rate limiter. */
  createClient: () => StravaClient;
}

/** Options for {@link createServices}. */
export interface CreateServicesOptions {
  /** Enable debug-level logging. */
  verbose?: boolean;
  /** Suppress console logging (e.g. while a progress bar is active). */
  quietConsole?: boolean;
}

/**
 * Compose the application's services from configuration. Centralizes wiring so
 * commands receive ready-to-use collaborators and remain easily testable.
 *
 * @param options - {@link CreateServicesOptions}.
 * @returns The wired {@link Services} container.
 */
export function createServices(options: CreateServicesOptions = {}): Services {
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    homeDir: config.homeDir,
    verbose: options.verbose,
    quietConsole: options.quietConsole,
  });
  const tokenStore = new TokenStore(getTokensPath(config.homeDir));
  const oauthClient = new OAuthClient({
    oauthBaseUrl: config.oauthBaseUrl,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  });
  const authManager = new AuthManager({
    oauthClient,
    tokenStore,
    config: {
      redirectUri: config.redirectUri,
      scope: config.scope,
      oauthHost: config.oauthHost,
      oauthPort: config.oauthPort,
    },
    logger,
  });
  const rateLimiter = new RateLimiter({ logger });
  const createClient = (): StravaClient =>
    new StravaClient({
      apiBaseUrl: config.apiBaseUrl,
      tokenProvider: authManager,
      rateLimiter,
      logger,
    });

  return { config, logger, tokenStore, authManager, rateLimiter, createClient };
}
