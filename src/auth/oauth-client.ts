import axios, { type AxiosInstance } from 'axios';
import type { StravaTokenResponse, StravaTokens } from '../types/strava.js';
import { toStravaApiError } from '../api/errors.js';

/** Options for constructing an {@link OAuthClient}. */
export interface OAuthClientOptions {
  /** Base URL for Strava OAuth (e.g. `https://www.strava.com`). */
  oauthBaseUrl: string;
  /** Strava API application client id. */
  clientId: string;
  /** Strava API application client secret. */
  clientSecret: string;
  /** Pre-built Axios instance, primarily for testing. */
  axiosInstance?: AxiosInstance;
}

/** Parameters for building the browser authorization URL. */
export interface AuthorizeUrlParams {
  /** Redirect URI registered with the Strava application. */
  redirectUri: string;
  /** Requested scopes (comma-separated). */
  scope: string;
  /** Opaque CSRF state value echoed back to the callback. */
  state: string;
}

/**
 * Client for Strava's OAuth2 endpoints (authorization URL construction, code
 * exchange, token refresh and revocation). Kept separate from the authenticated
 * API client because these calls use the OAuth base URL and no bearer token.
 * All token requests are sent form-encoded, per Strava's documented contract.
 */
export class OAuthClient {
  private readonly options: OAuthClientOptions;
  private readonly http: AxiosInstance;

  constructor(options: OAuthClientOptions) {
    this.options = options;
    this.http = options.axiosInstance ?? axios.create({ timeout: 30_000 });
  }

  /**
   * Build the URL the user opens in a browser to authorize the application.
   *
   * @param params - {@link AuthorizeUrlParams}.
   * @returns The fully-qualified authorization URL.
   */
  buildAuthorizeUrl(params: AuthorizeUrlParams): string {
    const url = new URL('/oauth/authorize', this.options.oauthBaseUrl);
    url.searchParams.set('client_id', this.options.clientId);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', params.scope);
    url.searchParams.set('approval_prompt', 'auto');
    url.searchParams.set('state', params.state);
    return url.toString();
  }

  /**
   * Exchange an authorization code for an access/refresh token pair.
   *
   * @param code - The authorization code returned to the callback.
   * @returns The resulting {@link StravaTokens}.
   */
  async exchangeCode(code: string): Promise<StravaTokens> {
    return this.postToken({
      client_id: this.options.clientId,
      client_secret: this.options.clientSecret,
      code,
      grant_type: 'authorization_code',
    });
  }

  /**
   * Exchange a refresh token for a fresh access token.
   *
   * @param refreshToken - The current refresh token.
   * @returns The refreshed {@link StravaTokens}.
   */
  async refresh(refreshToken: string): Promise<StravaTokens> {
    return this.postToken({
      client_id: this.options.clientId,
      client_secret: this.options.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  private async postToken(body: Record<string, string>): Promise<StravaTokens> {
    try {
      const url = new URL('/oauth/token', this.options.oauthBaseUrl).toString();
      // Strava's token endpoint is documented with form-encoded parameters.
      const response = await this.http.post<StravaTokenResponse>(url, new URLSearchParams(body));
      return toTokens(response.data);
    } catch (error) {
      throw toStravaApiError(error);
    }
  }

  /**
   * Revoke a token server-side (deauthorization), invalidating all of the
   * application's tokens for the athlete. Uses the recommended
   * `POST /oauth/revoke` endpoint with HTTP Basic authentication.
   *
   * @param token - An access or refresh token to revoke.
   */
  async revoke(token: string): Promise<void> {
    try {
      const url = new URL('/oauth/revoke', this.options.oauthBaseUrl).toString();
      const basic = Buffer.from(`${this.options.clientId}:${this.options.clientSecret}`).toString(
        'base64',
      );
      await this.http.post(url, new URLSearchParams({ token }), {
        headers: { Authorization: `Basic ${basic}` },
      });
    } catch (error) {
      throw toStravaApiError(error);
    }
  }
}

/** Map a raw Strava token response into our internal {@link StravaTokens}. */
export function toTokens(response: StravaTokenResponse): StravaTokens {
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    expiresAt: response.expires_at,
    scope: response.scope,
    athleteId: response.athlete?.id,
  };
}

/**
 * Determine whether a granted scope string includes a required scope. Strava
 * returns granted scopes as a space- or comma-delimited list.
 *
 * @param granted - The granted scope string (may be undefined).
 * @param required - The scope to check for (e.g. `activity:write`).
 */
export function hasScope(granted: string | undefined, required: string): boolean {
  if (!granted) {
    return false;
  }
  return granted
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(required);
}
