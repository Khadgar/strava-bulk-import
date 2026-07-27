/**
 * Type definitions for the subset of the Strava REST API used by this CLI.
 * See https://developers.strava.com/docs/reference/ for the full reference.
 */

/** OAuth token set persisted locally and used to authenticate API requests. */
export interface StravaTokens {
  /** Short-lived bearer token used in the `Authorization` header. */
  accessToken: string;
  /** Long-lived token used to obtain a fresh access token. */
  refreshToken: string;
  /** Absolute expiry of the access token, in Unix epoch seconds. */
  expiresAt: number;
  /** Space/comma separated OAuth scopes granted by the athlete. */
  scope?: string;
  /** Numeric id of the authenticated athlete, when known. */
  athleteId?: number;
}

/** Raw token payload returned by the Strava OAuth token endpoint. */
export interface StravaTokenResponse {
  token_type: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in: number;
  athlete?: { id: number };
  /** Space-delimited list of scopes actually granted by the athlete. */
  scope?: string;
}

/** Upload `data_type` values accepted by the Strava upload endpoint. */
export type UploadDataType = 'gpx' | 'gpx.gz' | 'tcx' | 'tcx.gz' | 'fit' | 'fit.gz';

/** Supported source file extensions (lower-case, without the leading dot). */
export type SupportedExtension = 'gpx' | 'tcx' | 'fit' | 'gpx.gz' | 'tcx.gz' | 'fit.gz';

/** Response body of `POST /uploads` and `GET /uploads/{id}`. */
export interface StravaUploadResponse {
  /** Numeric upload id. */
  id: number;
  /** String form of the upload id (safe for large integers). */
  id_str: string;
  /** Caller-provided external identifier, echoed back. */
  external_id: string | null;
  /** Human-readable error message, or null while processing/succeeded. */
  error: string | null;
  /** Human-readable processing status message. */
  status: string;
  /** Id of the created activity once processing completes, else null. */
  activity_id: number | null;
}

/** Parameters accepted when creating an upload. */
export interface UploadParams {
  dataType: UploadDataType;
  name?: string;
  description?: string;
  externalId?: string;
  trainer?: boolean;
  commute?: boolean;
}

/** Parsed snapshot of Strava's rate-limit response headers. */
export interface RateLimitSnapshot {
  /** Requests allowed in the rolling 15-minute window. */
  shortTermLimit: number;
  /** Requests allowed per day. */
  dailyLimit: number;
  /** Requests used in the current 15-minute window. */
  shortTermUsage: number;
  /** Requests used today. */
  dailyUsage: number;
  /** When this snapshot was captured (epoch ms). */
  readAt: number;
}

/** Minimal athlete profile returned by `GET /athlete`. */
export interface StravaAthlete {
  id: number;
  username: string | null;
  firstname: string | null;
  lastname: string | null;
}
