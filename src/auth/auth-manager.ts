import { randomBytes } from 'node:crypto';
import type { TokenProvider } from '../api/strava-client.js';
import { StravaApiError } from '../api/errors.js';
import type { Logger } from '../logging/logger.js';
import type { StravaTokens } from '../types/strava.js';
import { openUrl } from '../utils/open-url.js';
import { sleep } from '../utils/time.js';
import { hasScope, type OAuthClient } from './oauth-client.js';
import type { TokenStore } from './token-store.js';
import { waitForOAuthCallback, type WaitForCallbackOptions } from './oauth-server.js';

/** Number of revocation attempts made on transient failures. */
const REVOKE_MAX_ATTEMPTS = 3;

/** Seconds of leeway before real expiry at which a token is considered stale. */
const EXPIRY_SKEW_SECONDS = 120;

/** Configuration slice needed by the {@link AuthManager}. */
export interface AuthManagerConfig {
  redirectUri: string;
  scope: string;
  oauthHost: string;
  oauthPort: number;
}

/** Injectable dependencies for {@link AuthManager}. */
export interface AuthManagerDeps {
  oauthClient: OAuthClient;
  tokenStore: TokenStore;
  config: AuthManagerConfig;
  logger?: Logger;
  /** Browser opener (injectable for tests). Default {@link openUrl}. */
  openBrowser?: (url: string) => Promise<void>;
  /** Callback waiter (injectable for tests). Default {@link waitForOAuthCallback}. */
  waitForCallback?: (options: WaitForCallbackOptions) => Promise<{ code: string; scope?: string }>;
  /** Clock in epoch seconds (injectable). Default derived from `Date.now`. */
  nowSeconds?: () => number;
}

/** Raised when an operation requires authentication but none is available. */
export class NotAuthenticatedError extends Error {
  constructor() {
    super('Not authenticated. Run "strava-import login" first.');
    this.name = 'NotAuthenticatedError';
  }
}

/**
 * Orchestrates the OAuth login flow and provides valid access tokens to the
 * API client, refreshing transparently and persisting updates. Implements
 * {@link TokenProvider}. Concurrent refreshes are coalesced (single-flight).
 */
export class AuthManager implements TokenProvider {
  private readonly deps: AuthManagerDeps;
  private tokens?: StravaTokens;
  private refreshInFlight?: Promise<string>;

  constructor(deps: AuthManagerDeps) {
    this.deps = deps;
  }

  /**
   * Run the interactive OAuth2 authorization-code flow: open the browser,
   * capture the callback, exchange the code, and persist the tokens.
   *
   * @returns The newly obtained {@link StravaTokens}.
   */
  async login(): Promise<StravaTokens> {
    const { config, logger } = this.deps;
    const state = randomBytes(16).toString('hex');
    const authorizeUrl = this.deps.oauthClient.buildAuthorizeUrl({
      redirectUri: config.redirectUri,
      scope: config.scope,
      state,
    });

    const waitForCallback = this.deps.waitForCallback ?? waitForOAuthCallback;
    const openBrowser = this.deps.openBrowser ?? openUrl;

    logger?.info('Opening browser for Strava authorization...');
    logger?.info(`If it does not open automatically, visit:\n${authorizeUrl}`);

    const callbackPromise = waitForCallback({
      host: config.oauthHost,
      port: config.oauthPort,
      path: new URL(config.redirectUri).pathname,
      expectedState: state,
      logger,
    });
    await openBrowser(authorizeUrl);

    const { code, scope } = await callbackPromise;
    const tokens = await this.deps.oauthClient.exchangeCode(code);
    const granted = tokens.scope ?? scope ?? config.scope;
    tokens.scope = granted;
    await this.persist(tokens);
    this.warnIfMissingUploadScope(granted);
    logger?.info('Authorization complete; tokens stored securely.');
    return tokens;
  }

  /**
   * Remove stored credentials from memory and disk. When `revoke` is set, also
   * invalidate the tokens server-side (best-effort) before removing them.
   *
   * @param options - Set `revoke: true` to deauthorize with Strava.
   */
  async logout(options: { revoke?: boolean } = {}): Promise<void> {
    if (options.revoke) {
      await this.revokeTokens();
    }
    this.tokens = undefined;
    await this.deps.tokenStore.clear();
  }

  private warnIfMissingUploadScope(granted: string): void {
    if (!hasScope(granted, 'activity:write')) {
      this.deps.logger?.warn(
        `The "activity:write" scope was not granted (got: ${granted || 'none'}). ` +
          'Uploads will be rejected — run "strava-import login" again and accept the ' +
          'upload permission.',
      );
    }
  }

  private async revokeTokens(): Promise<void> {
    const tokens = await this.getStoredTokens();
    if (!tokens) {
      return;
    }
    for (let attempt = 1; attempt <= REVOKE_MAX_ATTEMPTS; attempt += 1) {
      try {
        await this.deps.oauthClient.revoke(tokens.refreshToken);
        this.deps.logger?.info('Revoked application access with Strava.');
        return;
      } catch (error) {
        const retryable = error instanceof StravaApiError && error.retryable;
        if (attempt === REVOKE_MAX_ATTEMPTS || !retryable) {
          this.deps.logger?.warn(
            `Server-side revocation failed (${errorMessage(error)}). ` +
              'Local tokens will still be removed.',
          );
          return;
        }
        await sleep(500);
      }
    }
  }

  /**
   * Return a valid access token, refreshing transparently when it is expired
   * or close to expiring.
   *
   * @returns A currently-valid access token string.
   * @throws {NotAuthenticatedError} When no tokens are available.
   */
  async getAccessToken(): Promise<string> {
    const tokens = await this.ensureTokens();
    if (this.isExpired(tokens)) {
      return this.refresh();
    }
    return tokens.accessToken;
  }

  /**
   * Force a token refresh. Concurrent callers share a single in-flight refresh.
   *
   * @returns The refreshed access token.
   */
  async refresh(): Promise<string> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = this.doRefresh().finally(() => {
      this.refreshInFlight = undefined;
    });
    return this.refreshInFlight;
  }

  /**
   * Load persisted tokens into memory (if not already loaded) without
   * triggering the login flow.
   *
   * @returns The stored tokens, or undefined if the user is not authenticated.
   */
  async getStoredTokens(): Promise<StravaTokens | undefined> {
    if (!this.tokens) {
      this.tokens = await this.deps.tokenStore.load();
    }
    return this.tokens;
  }

  private async doRefresh(): Promise<string> {
    const current = await this.ensureTokens();
    this.deps.logger?.debug('Refreshing access token');
    const refreshed = await this.deps.oauthClient.refresh(current.refreshToken);
    refreshed.scope = refreshed.scope ?? current.scope;
    refreshed.athleteId = refreshed.athleteId ?? current.athleteId;
    await this.persist(refreshed);
    return refreshed.accessToken;
  }

  private async ensureTokens(): Promise<StravaTokens> {
    const tokens = await this.getStoredTokens();
    if (!tokens) {
      throw new NotAuthenticatedError();
    }
    return tokens;
  }

  private async persist(tokens: StravaTokens): Promise<void> {
    this.tokens = tokens;
    await this.deps.tokenStore.save(tokens);
  }

  private isExpired(tokens: StravaTokens): boolean {
    const now = this.deps.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
    return tokens.expiresAt - EXPIRY_SKEW_SECONDS <= now;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
