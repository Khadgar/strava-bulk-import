import type { ImportState, StateBackendKind } from '../types/state.js';
import { readJson, writeJsonAtomic } from '../utils/fs.js';

/** Pluggable persistence backend for {@link ImportState}. */
export interface StateBackend {
  /** Load persisted state, or undefined if none exists yet. */
  load(): Promise<ImportState | undefined>;
  /** Persist the full state snapshot. */
  save(state: ImportState): Promise<void>;
  /** Release any resources (file handles, DB connections). */
  close(): Promise<void>;
}

/** JSON-file backed {@link StateBackend} using atomic writes. */
export class JsonStateBackend implements StateBackend {
  constructor(private readonly filePath: string) {}

  /** @inheritDoc */
  async load(): Promise<ImportState | undefined> {
    const state = await readJson<ImportState | undefined>(this.filePath, undefined);
    return state ?? undefined;
  }

  /** @inheritDoc */
  async save(state: ImportState): Promise<void> {
    await writeJsonAtomic(this.filePath, state);
  }

  /** @inheritDoc */
  async close(): Promise<void> {
    // Nothing to release for the JSON backend.
  }
}

/** Options for {@link createStateBackend}. */
export interface CreateBackendOptions {
  /** Path to the JSON state file (JSON backend) or SQLite database file. */
  statePath: string;
}

/**
 * Create a state backend of the requested kind. The SQLite backend is loaded
 * lazily so the optional `better-sqlite3` dependency is only required when used.
 *
 * @param kind - `json` or `sqlite`.
 * @param options - {@link CreateBackendOptions}.
 * @returns A ready {@link StateBackend}.
 * @throws If `sqlite` is requested but `better-sqlite3` is not installed.
 */
export async function createStateBackend(
  kind: StateBackendKind,
  options: CreateBackendOptions,
): Promise<StateBackend> {
  if (kind === 'sqlite') {
    const { SqliteStateBackend } = await import('./sqlite-backend.js');
    return SqliteStateBackend.create(deriveSqlitePath(options.statePath));
  }
  return new JsonStateBackend(options.statePath);
}

/** Derive a `.sqlite` path from a state path ending in `.json`. */
export function deriveSqlitePath(statePath: string): string {
  return statePath.replace(/\.json$/i, '.sqlite');
}
