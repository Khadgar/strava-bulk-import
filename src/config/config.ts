import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { getHomeDir } from './paths.js';

/** Validated, fully-resolved application configuration. */
export interface AppConfig {
  /** Strava API application client id (may be empty until `login`). */
  clientId: string;
  /** Strava API application client secret (may be empty until `login`). */
  clientSecret: string;
  /** Host the local OAuth callback server binds to. */
  oauthHost: string;
  /** Port the local OAuth callback server binds to. */
  oauthPort: number;
  /** Full redirect URI registered with Strava. */
  redirectUri: string;
  /** OAuth scopes requested during login. */
  scope: string;
  /** Base URL for the Strava REST API. */
  apiBaseUrl: string;
  /** Base URL for Strava OAuth endpoints. */
  oauthBaseUrl: string;
  /** Absolute path to the CLI home directory. */
  homeDir: string;
  /** Default Winston log level. */
  logLevel: LogLevel;
}

/** Supported Winston log levels. */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

const envSchema = z.object({
  STRAVA_CLIENT_ID: z.string().trim().default(''),
  STRAVA_CLIENT_SECRET: z.string().trim().default(''),
  STRAVA_OAUTH_HOST: z.string().trim().default('127.0.0.1'),
  STRAVA_OAUTH_PORT: z.coerce.number().int().positive().max(65535).default(3000),
  STRAVA_REDIRECT_URI: z.string().trim().url().optional(),
  STRAVA_SCOPE: z.string().trim().default('activity:write,read'),
  STRAVA_API_BASE_URL: z.string().trim().url().default('https://www.strava.com/api/v3'),
  STRAVA_OAUTH_BASE_URL: z.string().trim().url().default('https://www.strava.com'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
});

/**
 * Load and validate configuration from `.env` and the process environment.
 *
 * Missing OAuth credentials are tolerated here so that commands which do not
 * need them (e.g. `logout`) still work; use {@link requireOAuthCredentials}
 * to assert their presence where required.
 *
 * @param env - Environment map (defaults to process.env). Injectable for tests.
 * @returns The resolved {@link AppConfig}.
 * @throws {ConfigError} If provided values fail validation.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  loadDotenv();
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`Invalid configuration:\n${details}`);
  }

  const data = parsed.data;
  const homeDir = getHomeDir(env);
  const redirectUri =
    data.STRAVA_REDIRECT_URI ??
    `http://${data.STRAVA_OAUTH_HOST}:${data.STRAVA_OAUTH_PORT}/callback`;

  return {
    clientId: data.STRAVA_CLIENT_ID,
    clientSecret: data.STRAVA_CLIENT_SECRET,
    oauthHost: data.STRAVA_OAUTH_HOST,
    oauthPort: data.STRAVA_OAUTH_PORT,
    redirectUri,
    scope: data.STRAVA_SCOPE,
    apiBaseUrl: data.STRAVA_API_BASE_URL,
    oauthBaseUrl: data.STRAVA_OAUTH_BASE_URL,
    homeDir,
    logLevel: data.LOG_LEVEL,
  };
}

/**
 * Assert that OAuth client credentials are present, throwing a friendly,
 * actionable error otherwise.
 *
 * @param config - The loaded configuration.
 * @throws {ConfigError} When client id or secret is missing.
 */
export function requireOAuthCredentials(config: AppConfig): void {
  const missing: string[] = [];
  if (!config.clientId) missing.push('STRAVA_CLIENT_ID');
  if (!config.clientSecret) missing.push('STRAVA_CLIENT_SECRET');
  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required credentials: ${missing.join(', ')}.\n` +
        'Create a Strava API application at https://www.strava.com/settings/api ' +
        'and set these values in your .env file (see .env.example).',
    );
  }
}

/** Error thrown when configuration is missing or invalid. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}
