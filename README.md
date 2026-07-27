<p align="center">
  <img src="assets/icon.svg" alt="strava-bulk-import" width="128" height="128">
</p>

<h1 align="center">strava-bulk-import</h1>

A production-grade command-line tool for importing **thousands** of GPX, TCX and FIT
files into [Strava](https://www.strava.com) with maximum reliability.

It authenticates with Strava via OAuth2, scans a folder recursively, uploads every
activity, polls each upload to completion, detects duplicates, retries transient
failures with exponential backoff, respects Strava's rate limits, and persists its
progress so an interrupted run can be resumed exactly where it left off.

---

## Features

- 🔐 **OAuth2 login** with a local callback server and automatic token refresh
- 🔎 **Recursive scanning** for `.gpx`, `.tcx`, `.fit` and their `.gz` variants
- ⬆️ **Reliable uploads** — create → poll → complete, with duplicate detection
- ♻️ **Resumable** — crash-safe `state.json`; continue after Ctrl+C, crash or reboot
- 🔁 **Automatic retries** with exponential backoff + jitter on transient errors
- 🚦 **Rate-limit aware** — reads Strava's headers and throttles to never exceed limits
- 🧮 **Duplicate skipping** via content checksums (never re-upload the same file)
- 📊 **Live progress bar** with ETA plus per-file **CSV log** (`upload_log.csv`)
- 🧪 **Dry run**, **verbose logging**, configurable **concurrency** and **delays**
- 🧰 Optional **SQLite** state backend for very large imports
- 🛑 **Graceful shutdown** (finish in-flight uploads on the first Ctrl+C)

---

## Requirements

- **Node.js 22+**
- A Strava account and a Strava API application (free — see below)

---

## Installation

Clone and build from source:

```bash
git clone https://github.com/your-org/strava-bulk-import.git
cd strava-bulk-import
npm install
npm run build
npm link            # exposes the `strava-import` command globally (optional)
```

Or run without linking:

```bash
node dist/cli/bin.js --help
# during development (no build step, via tsx):
npm run dev -- --help
```

> The optional SQLite backend needs the native `better-sqlite3` package. It is listed
> as an **optional dependency**, so a normal `npm install` still succeeds if it cannot
> be built. Install it explicitly with `npm install better-sqlite3` to enable `--sqlite`.

---

## Creating a Strava API application

1. Sign in to Strava and open **Settings → API**: <https://www.strava.com/settings/api>.
2. Create an application. For **Authorization Callback Domain** enter `127.0.0.1`
   (just the host — no scheme, port or path). This matches the default
   `STRAVA_REDIRECT_URI` (`http://127.0.0.1:3000/callback`). If you prefer `localhost`,
   enter `localhost` here and set `STRAVA_OAUTH_HOST=localhost` in your `.env`.
3. Note your **Client ID** and **Client Secret**.
4. The tool requests the `activity:write` scope, which is required to upload activities.
   During `login`, if you decline that scope on the consent screen, the CLI warns you so
   you can re-run `login` before uploads start failing.

> Token requests are sent form-encoded and access tokens are refreshed automatically
> (Strava rotates the refresh token on every refresh, which the CLI persists). Running
> `logout --revoke` deauthorizes the app via Strava's recommended `POST /oauth/revoke`
> endpoint.

---

## Configuration

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

```dotenv
STRAVA_CLIENT_ID=12345
STRAVA_CLIENT_SECRET=your_client_secret

# OAuth callback (host/port must be reachable locally; domain must be "localhost")
STRAVA_OAUTH_HOST=127.0.0.1
STRAVA_OAUTH_PORT=3000
STRAVA_REDIRECT_URI=http://127.0.0.1:3000/callback

# Scope required for uploads
STRAVA_SCOPE=activity:write,read

# Optional overrides
# STRAVA_IMPORT_HOME=/custom/path   # where tokens & logs live (default: ~/.strava-bulk-import)
LOG_LEVEL=info
```

The **OAuth callback URL is fully configurable** via `STRAVA_REDIRECT_URI` (or the
host/port pair). It only needs to be reachable from your own browser during login.

Tokens are stored at `~/.strava-bulk-import/tokens.json` with owner-only permissions.

---

## Usage

```text
strava-import <command> [options]

Commands:
  login                 Authenticate with Strava via OAuth2 and store tokens.
  upload <dir>          Scan a directory and upload all activities to Strava.
  resume [dir]          Resume a previously-interrupted import, retrying failures.
  status                Show authentication and import status (offline).
  logout [--revoke]     Remove stored credentials (and optionally deauthorize).

Global options:
  -v, --verbose         Enable verbose (debug) logging.
  -V, --version         Print the version.
  -h, --help            Show help.
```

### `upload` / `resume` options

| Option | Default | Description |
| --- | --- | --- |
| `--no-recursive` | recurse | Do not descend into sub-directories. |
| `-c, --concurrency <n>` | `4` | Number of concurrent uploads. |
| `--retry <n>` | `4` | Retries per API call for transient failures. |
| `--dry-run` | off | Scan and report actions without uploading (works offline). |
| `--no-skip-duplicates` | skip | Upload even if identical content was already uploaded. |
| `-e, --extensions <list>` | all | Comma-separated subset of `gpx,tcx,fit`. |
| `--match <glob>` | — | Only import files matching this glob. |
| `--newer-than <when>` | — | Only files newer than a date or age (`7d`, `12h`, `30m`). |
| `--state-file <path>` | `./state.json` | JSON state file location. |
| `--log-file <path>` | `./upload_log.csv` | CSV upload log location. |
| `--sqlite` | off | Use the optional SQLite state backend. |
| `--upload-delay <ms>` | `0` | Extra delay inserted after each upload. |
| `--poll-interval <ms>` | `2000` | Delay between upload status polls. |
| `--no-progress` | on | Disable the live progress bar. |

---

## Examples

Authenticate once:

```bash
strava-import login
```

Upload a folder of activities recursively:

```bash
strava-import upload ./activities
```

Preview what would happen (no uploads, no network needed):

```bash
strava-import upload ./activities --dry-run
```

Only FIT files modified in the last week, 8 at a time:

```bash
strava-import upload ./exports --extensions fit --newer-than 7d --concurrency 8
```

Only files matching a glob, with a gentle pace:

```bash
strava-import upload ./exports --match "**/2024-*.gpx" --upload-delay 500
```

Check progress at any time (reads local state, no API calls):

```bash
strava-import status
```

Sign out and remove stored tokens (add `--revoke` to also deauthorize the app on
Strava, invalidating the tokens server-side):

```bash
strava-import logout            # remove local tokens only
strava-import logout --revoke   # also revoke access with Strava
```

While uploading, the tool shows a live bar:

```text
Found 2841 activities.
  ████████████████░░░░░░░  1843/2841 | ↑1544 =286 ✗4 ↻9 | ETA 00:13:11
```

---

## Resume uploads

Every completed file is checkpointed to `state.json`. If the process is interrupted
(Ctrl+C, crash, network drop, machine reboot), simply run:

```bash
strava-import resume
```

`resume` recovers the source directory from the state file (or pass one explicitly:
`strava-import resume ./activities`), re-scans for any new files, retries previously
**failed** files, re-polls any uploads that were **in flight** when interrupted
(so activities are never uploaded twice), and skips everything already done.

If you use a non-default state location, pass the same `--state-file` you used for
`upload`.

---

## Rate limits

Strava enforces per-application limits (a rolling **15-minute** window and a **daily**
window). This tool:

- Reads the `X-RateLimit-Limit` and `X-RateLimit-Usage` response headers after every call.
- Proactively **throttles** when usage approaches a limit, waiting until the window resets.
- Honors **HTTP 429** responses (including any `Retry-After` header) with a hard pause.
- Keeps a small safety reserve so it **never** spends your last request budget.

You can further pace requests with `--upload-delay` and `--concurrency`. The defaults are
conservative and safe for large imports.

---

## Duplicate uploads

Duplicates are handled at two levels:

1. **Local checksum skip** — each file's SHA-256 is recorded when it uploads
   successfully. Byte-identical files (even under different names) are skipped instantly
   on later runs. Disable with `--no-skip-duplicates`. Checksums are cached so unchanged
   files are never re-hashed.
2. **Server-side detection** — if Strava reports an upload as a duplicate
   (`... duplicate of activity <id>`), it is recorded as a **duplicate** (not a failure),
   along with the existing activity id.

---

## Output files

- **`state.json`** — full, resumable state: every file's status, upload id, activity id,
  attempts, timestamps, plus the checksum index. Written atomically.
- **`upload_log.csv`** — human/spreadsheet-friendly log with columns:
  `filename, status, uploadId, activityId, error, attempts, startedAt, completedAt`.
- **`~/.strava-bulk-import/logs/app.log`** and **`error.log`** — structured Winston logs.

---

## Troubleshooting

| Symptom | Cause / Fix |
| --- | --- |
| `Missing required credentials` | Set `STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET` in `.env`. |
| Browser doesn't open on `login` | Copy the printed authorization URL into your browser manually. |
| `Timed out waiting for authorization` | Complete the browser consent within 5 minutes; ensure the callback port is free. |
| `State parameter mismatch` | Retry `login`; do not reuse an old authorization URL. |
| `401` during upload | Token expired/invalid — the tool auto-refreshes; if it persists, run `login` again. |
| `403 Forbidden` | Your app lacks the `activity:write` scope. Re-run `login` to grant it. |
| Many `429` pauses | You're near the rate limit; lower `--concurrency` or add `--upload-delay`. |
| Some files `failed` | Run `strava-import resume` to retry them; inspect `error` in `upload_log.csv`. |
| `--sqlite` errors | Install the optional native module: `npm install better-sqlite3`. |

Run any command with `-v/--verbose` for debug-level logging (also written to `app.log`).

---

## Architecture

The project is small, modular and strongly typed. Each module has a single
responsibility and is unit-tested in isolation via dependency injection.

```text
src/
  auth/       OAuth2: local callback server, token store, refresh (single-flight)
  api/        Axios Strava client, typed errors, rate limiter
  scanner/    Recursive file discovery + checksum cache
  state/      Crash-safe state manager, CSV logger, JSON + optional SQLite backends
  uploader/   Retry/backoff, single-file worker (upload+poll), concurrent engine
  logging/    Winston (console + rotating file transports)
  config/     .env loading + zod validation + path resolution
  cli/        Commander program, commands, progress bar, DI container
  types/      Shared type definitions
  utils/      Time, filesystem (atomic writes, streaming checksum), helpers
```

**Upload flow (per file):**

```text
scan → checksum → (skip if duplicate) → create upload → receive upload id
     → poll status ─┬─ ready       → log success (activity id)
                    ├─ duplicate   → log duplicate (existing activity id)
                    ├─ processing  → keep polling
                    └─ error/429/5xx → retry w/ backoff, or log failure
```

Design principles: pure functions where practical, dependency injection for all I/O
(clock, sleep, HTTP, filesystem) so logic is deterministically testable, no function
longer than ~60 lines, and every public function documented with JSDoc.

---

## Development

```bash
npm run build         # compile TypeScript to dist/
npm run typecheck     # type-check only
npm test              # run the Vitest suite
npm run test:coverage # tests with coverage
npm run lint          # ESLint
npm run format        # Prettier (write)
npm run dev -- upload ./activities --dry-run   # run from source via tsx
```

Tests cover the scanner, state manager, retry/backoff, duplicate detection, rate limiter
and error classification.

---

## Branding

The application icon (`assets/`) is an **original** mark and does not use any Strava
logo, the Strava "chevron", or the Strava wordmark, in line with
[Strava's brand guidelines](https://developers.strava.com/guidelines/) (which prohibit
using any part of a Strava logo as an application icon). The Strava brand color
(`#FC5200`) is used only as an accent.

If you display Strava data or advertise interoperability, add Strava's official
attribution assets **separately** (they must not be modified or used as your icon):

- "Connect with Strava" button for the OAuth entry point
- "Powered by Strava" / "Compatible with Strava" logo where you show Strava data
- "View on Strava" text links back to source activities

## License

[MIT](./LICENSE) © strava-bulk-import contributors

> This project is not affiliated with or endorsed by Strava. "Strava" is a trademark of
> Strava, Inc. Use the Strava API in accordance with their
> [API Agreement](https://www.strava.com/legal/api).
