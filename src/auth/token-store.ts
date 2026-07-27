import fs from 'node:fs/promises';
import { z } from 'zod';
import type { StravaTokens } from '../types/strava.js';
import { pathExists, writeJsonAtomic, isNotFound } from '../utils/fs.js';

const tokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number().int().nonnegative(),
  scope: z.string().optional(),
  athleteId: z.number().int().optional(),
});

/**
 * Persists the OAuth token set to a single JSON file in the CLI home directory,
 * with best-effort owner-only file permissions.
 */
export class TokenStore {
  constructor(private readonly tokensPath: string) {}

  /** Absolute path to the backing token file. */
  getPath(): string {
    return this.tokensPath;
  }

  /**
   * Load and validate persisted tokens.
   *
   * @returns The stored {@link StravaTokens}, or undefined if none exist.
   * @throws If the token file exists but is corrupt/invalid.
   */
  async load(): Promise<StravaTokens | undefined> {
    let raw: string;
    try {
      raw = await fs.readFile(this.tokensPath, 'utf8');
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
    const parsed = tokensSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new Error(
        `Stored tokens at ${this.tokensPath} are invalid. Run "strava-import login" again.`,
      );
    }
    return parsed.data;
  }

  /**
   * Persist tokens atomically and restrict file permissions to the owner.
   *
   * @param tokens - The {@link StravaTokens} to store.
   */
  async save(tokens: StravaTokens): Promise<void> {
    await writeJsonAtomic(this.tokensPath, tokens);
    await this.restrictPermissions();
  }

  /** Remove the stored token file, if present. */
  async clear(): Promise<void> {
    try {
      await fs.unlink(this.tokensPath);
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }
    }
  }

  /** Whether a token file currently exists on disk. */
  async exists(): Promise<boolean> {
    return pathExists(this.tokensPath);
  }

  private async restrictPermissions(): Promise<void> {
    try {
      await fs.chmod(this.tokensPath, 0o600);
    } catch {
      // chmod is a no-op / unsupported on some platforms (e.g. Windows); ignore.
    }
  }
}
