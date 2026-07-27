import express, { type Request, type Response } from 'express';
import type { Logger } from '../logging/logger.js';

/** Options for {@link waitForOAuthCallback}. */
export interface WaitForCallbackOptions {
  /** Interface/host to bind the temporary server to. */
  host: string;
  /** Port to listen on (must match the registered redirect URI). */
  port: number;
  /** Callback path. Default `/callback`. */
  path?: string;
  /** Expected CSRF `state` value; a mismatch is rejected. */
  expectedState: string;
  /** How long to wait for the user to authorize, in ms. Default 300000. */
  timeoutMs?: number;
  /** Optional logger. */
  logger?: Logger;
}

/** Successful callback payload. */
export interface CallbackResult {
  /** The authorization code to exchange for tokens. */
  code: string;
  /** The scopes actually granted by the athlete. */
  scope?: string;
}

/**
 * Start a short-lived local HTTP server and resolve once Strava redirects the
 * browser back with an authorization code. The server is always torn down
 * before the promise settles.
 *
 * @param options - {@link WaitForCallbackOptions}.
 * @returns The {@link CallbackResult} on success.
 * @throws If the user denies access, state mismatches, or the wait times out.
 */
export function waitForOAuthCallback(options: WaitForCallbackOptions): Promise<CallbackResult> {
  const path = options.path ?? '/callback';
  const timeoutMs = options.timeoutMs ?? 300_000;

  return new Promise<CallbackResult>((resolve, reject) => {
    const app = express();
    const control: { settled: boolean; timer?: ReturnType<typeof setTimeout> } = { settled: false };

    const finish = (fn: () => void): void => {
      if (control.settled) return;
      control.settled = true;
      if (control.timer) clearTimeout(control.timer);
      server.close(() => fn());
    };

    app.get(path, (req: Request, res: Response) => {
      handleCallback(req, res, options.expectedState, {
        onSuccess: (result) => finish(() => resolve(result)),
        onError: (message, error) => {
          res.status(400).send(renderPage('Authorization failed', message, false));
          finish(() => reject(error));
        },
      });
    });

    const server = app.listen(options.port, options.host, () => {
      options.logger?.debug(`OAuth callback server listening on ${options.host}:${options.port}`);
    });
    server.on('error', (error) => finish(() => reject(error)));

    control.timer = setTimeout(() => {
      finish(() => reject(new Error(`Timed out waiting for authorization after ${timeoutMs}ms`)));
    }, timeoutMs);
    control.timer.unref?.();
  });
}

function handleCallback(
  req: Request,
  res: Response,
  expectedState: string,
  handlers: {
    onSuccess: (result: CallbackResult) => void;
    onError: (message: string, error: Error) => void;
  },
): void {
  const { code, state, error, scope } = req.query;

  if (typeof error === 'string' && error) {
    handlers.onError(`Strava returned an error: ${error}`, new Error(`OAuth denied: ${error}`));
    return;
  }
  if (typeof state !== 'string' || state !== expectedState) {
    handlers.onError(
      'State parameter mismatch (possible CSRF).',
      new Error('OAuth state mismatch'),
    );
    return;
  }
  if (typeof code !== 'string' || !code) {
    handlers.onError('No authorization code was provided.', new Error('OAuth code missing'));
    return;
  }

  res
    .status(200)
    .send(
      renderPage(
        'Authorization successful',
        'You have authorized strava-bulk-import. You can close this tab and return to your terminal.',
        true,
      ),
    );
  handlers.onSuccess({ code, scope: typeof scope === 'string' ? scope : undefined });
}

/** Render a minimal styled HTML response page for the browser. */
function renderPage(title: string, message: string, ok: boolean): string {
  const color = ok ? '#fc4c02' : '#b00020';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font-family: system-ui, sans-serif; background: #fafafa; color: #222;
         display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
  .card { background: #fff; padding: 2.5rem 3rem; border-radius: 12px;
          box-shadow: 0 8px 30px rgba(0,0,0,0.08); max-width: 460px; text-align: center; }
  h1 { color: ${color}; margin: 0 0 0.5rem; font-size: 1.4rem; }
  p { color: #555; line-height: 1.5; }
</style></head>
<body><div class="card"><h1>${title}</h1><p>${message}</p></div></body></html>`;
}
