import { createRequire } from 'node:module';

/**
 * Resolve the package version at runtime from the nearest package.json.
 * Uses `createRequire` so it works both from compiled `dist` and via tsx.
 *
 * @returns The semantic version string, or `0.0.0` if it cannot be read.
 */
export function getVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require('../../package.json') as { version?: string };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
