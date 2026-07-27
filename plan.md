# strava-bulk-import — Build Plan

Production-quality TypeScript CLI to bulk-import GPX/TCX/FIT files into Strava.

## Tech
TypeScript (ESM, NodeNext) · Node 22+ · axios · express · dotenv · commander ·
p-limit · cli-progress · winston · csv-writer · fast-glob · zod · vitest · prettier · eslint.

## Phases
- [x] Phase 1 — Architecture, scaffolding, tooling (package.json, tsconfig, eslint, prettier, vitest)
- [x] Phase 2 — Config + logging (env/zod, winston, config dir paths)
- [x] Phase 3 — OAuth authentication (express callback, token store, refresh)
- [x] Phase 4 — Strava API client (axios, rate limiter, typed errors)
- [x] Phase 5 — File scanner (fast-glob, extension filter, checksum cache)
- [x] Phase 6 — State management (JSON state, CSV log, optional SQLite)
- [x] Phase 7 — Upload engine (retry/backoff, poll, duplicate detect, concurrency)
- [x] Phase 8 — CLI commands (login/upload/status/resume/logout) + progress bar
- [x] Phase 9 — Tests (scanner, state, retry, duplicate, rate limiter)
- [x] Phase 10 — README, LICENSE, .env.example; final build/lint/test

## Module layout
```
src/
  auth/      oauth server, token store, auth manager
  api/       strava client, rate limiter, errors
  uploader/  upload engine, worker, retry
  scanner/   file scanner, checksum cache
  state/     state manager, csv logger, sqlite backend
  logging/   winston logger
  config/    env + paths (zod validated)
  cli/       commander program + commands + progress
  types/     shared types
  utils/     time, fs, async helpers
```

## Conventions
- ESM, all relative imports end in `.js`.
- Functions <= ~60 lines, files small, DI for testability.
- Every exported function documented with JSDoc.
