import { describe, it, expect } from 'vitest';
import {
  isDuplicateMessage,
  parseDuplicateActivityId,
  classifyUploadResponse,
} from '../src/uploader/duplicate.js';
import type { StravaUploadResponse } from '../src/types/strava.js';

function response(overrides: Partial<StravaUploadResponse>): StravaUploadResponse {
  return {
    id: 1,
    id_str: '1',
    external_id: null,
    error: null,
    status: 'Your activity is still being processed.',
    activity_id: null,
    ...overrides,
  };
}

describe('isDuplicateMessage', () => {
  it('detects duplicate error strings', () => {
    expect(isDuplicateMessage('ride.gpx duplicate of activity 12345')).toBe(true);
    expect(isDuplicateMessage('This file is a duplicate.')).toBe(true);
  });

  it('returns false for non-duplicates and empty values', () => {
    expect(isDuplicateMessage('There was an error processing your activity.')).toBe(false);
    expect(isDuplicateMessage(null)).toBe(false);
    expect(isDuplicateMessage(undefined)).toBe(false);
    expect(isDuplicateMessage('')).toBe(false);
  });
});

describe('parseDuplicateActivityId', () => {
  it('extracts the existing activity id', () => {
    expect(parseDuplicateActivityId('ride.gpx duplicate of activity 987654')).toBe(987654);
    expect(parseDuplicateActivityId('duplicate of 42')).toBe(42);
  });

  it('returns undefined when no id is present', () => {
    expect(parseDuplicateActivityId('duplicate detected')).toBeUndefined();
    expect(parseDuplicateActivityId(null)).toBeUndefined();
  });
});

describe('classifyUploadResponse', () => {
  it('classifies a duplicate with its activity id', () => {
    const result = classifyUploadResponse(response({ error: 'x.gpx duplicate of activity 555' }));
    expect(result).toEqual({ kind: 'duplicate', activityId: 555 });
  });

  it('classifies a generic processing error', () => {
    const result = classifyUploadResponse(response({ error: 'There was an error.' }));
    expect(result).toEqual({ kind: 'error', message: 'There was an error.' });
  });

  it('classifies a ready activity', () => {
    const result = classifyUploadResponse(
      response({ status: 'Your activity is ready.', activity_id: 777 }),
    );
    expect(result).toEqual({ kind: 'ready', activityId: 777 });
  });

  it('classifies a still-processing upload', () => {
    expect(classifyUploadResponse(response({}))).toEqual({ kind: 'processing' });
  });
});
