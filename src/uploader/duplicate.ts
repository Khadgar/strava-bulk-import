import type { StravaUploadResponse } from '../types/strava.js';

/** Classification of a completed (or errored) upload response. */
export type UploadClassification =
  | { kind: 'processing' }
  | { kind: 'ready'; activityId: number }
  | { kind: 'duplicate'; activityId?: number }
  | { kind: 'error'; message: string };

const DUPLICATE_PATTERN = /duplicate of (?:activity\s*)?(\d+)/i;

/**
 * Whether a Strava upload error message indicates a duplicate activity.
 *
 * @param message - The `error` string from an upload response.
 */
export function isDuplicateMessage(message: string | null | undefined): boolean {
  if (!message) {
    return false;
  }
  return /duplicate/i.test(message);
}

/**
 * Extract the existing activity id from a duplicate error message, if present.
 *
 * @param message - The `error` string from an upload response.
 * @returns The activity id, or undefined if not found.
 */
export function parseDuplicateActivityId(message: string | null | undefined): number | undefined {
  if (!message) {
    return undefined;
  }
  const match = DUPLICATE_PATTERN.exec(message);
  return match ? Number(match[1]) : undefined;
}

/**
 * Classify an upload response into an actionable outcome. This is the single
 * source of truth for interpreting Strava's polling responses.
 *
 * @param response - The upload response from create or poll.
 * @returns The {@link UploadClassification}.
 */
export function classifyUploadResponse(response: StravaUploadResponse): UploadClassification {
  if (response.error) {
    if (isDuplicateMessage(response.error)) {
      return { kind: 'duplicate', activityId: parseDuplicateActivityId(response.error) };
    }
    return { kind: 'error', message: response.error };
  }
  if (typeof response.activity_id === 'number' && response.activity_id > 0) {
    return { kind: 'ready', activityId: response.activity_id };
  }
  return { kind: 'processing' };
}
