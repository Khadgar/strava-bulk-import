import { spawn } from 'node:child_process';

/**
 * Best-effort open of a URL in the user's default browser. Never throws — if
 * the platform command is unavailable the caller should still print the URL.
 *
 * @param url - The URL to open.
 */
export async function openUrl(url: string): Promise<void> {
  const platform = process.platform;
  try {
    if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Ignore: caller prints the URL as a fallback.
  }
}
