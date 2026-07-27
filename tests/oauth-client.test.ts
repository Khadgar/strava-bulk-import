import { describe, it, expect, vi } from 'vitest';
import type { AxiosInstance } from 'axios';
import { OAuthClient, toTokens, hasScope } from '../src/auth/oauth-client.js';
import type { StravaTokenResponse } from '../src/types/strava.js';

const TOKEN_RESPONSE: StravaTokenResponse = {
  token_type: 'Bearer',
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_at: 1568775134,
  expires_in: 21600,
  scope: 'read,activity:write',
  athlete: { id: 7 },
};

function makeClient(resolved: unknown = { data: TOKEN_RESPONSE }): {
  client: OAuthClient;
  post: ReturnType<typeof vi.fn>;
} {
  const post = vi.fn().mockResolvedValue(resolved);
  const http = { post } as unknown as AxiosInstance;
  const client = new OAuthClient({
    oauthBaseUrl: 'https://www.strava.com',
    clientId: '12345',
    clientSecret: 'abc123',
    axiosInstance: http,
  });
  return { client, post };
}

describe('OAuthClient.exchangeCode', () => {
  it('posts form-encoded params to the token endpoint', async () => {
    const { client, post } = makeClient();
    const tokens = await client.exchangeCode('the-code');

    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe('https://www.strava.com/oauth/token');
    expect(body).toBeInstanceOf(URLSearchParams);
    expect(config).toBeUndefined();
    const params = body as URLSearchParams;
    expect(params.get('grant_type')).toBe('authorization_code');
    expect(params.get('code')).toBe('the-code');
    expect(params.get('client_id')).toBe('12345');
    expect(params.get('client_secret')).toBe('abc123');

    expect(tokens).toMatchObject({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: 1568775134,
      scope: 'read,activity:write',
      athleteId: 7,
    });
  });
});

describe('OAuthClient.refresh', () => {
  it('posts a refresh_token grant, form-encoded', async () => {
    const { client, post } = makeClient();
    await client.refresh('refresh-old');
    const body = post.mock.calls[0][1] as URLSearchParams;
    expect(body).toBeInstanceOf(URLSearchParams);
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('refresh-old');
  });
});

describe('OAuthClient.revoke', () => {
  it('posts token with HTTP Basic auth to the revoke endpoint', async () => {
    const { client, post } = makeClient({ data: '' });
    await client.revoke('refresh-1');

    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe('https://www.strava.com/oauth/revoke');
    expect(body).toBeInstanceOf(URLSearchParams);
    expect((body as URLSearchParams).get('token')).toBe('refresh-1');
    const expected = Buffer.from('12345:abc123').toString('base64');
    expect(config.headers.Authorization).toBe(`Basic ${expected}`);
  });
});

describe('toTokens', () => {
  it('maps the granted scope from the response', () => {
    expect(toTokens(TOKEN_RESPONSE).scope).toBe('read,activity:write');
    const { scope: _omit, ...withoutScope } = TOKEN_RESPONSE;
    expect(toTokens(withoutScope).scope).toBeUndefined();
  });
});

describe('hasScope', () => {
  it('detects a scope in space- or comma-delimited lists', () => {
    expect(hasScope('read activity:write', 'activity:write')).toBe(true);
    expect(hasScope('read,activity:write', 'activity:write')).toBe(true);
    expect(hasScope('read', 'activity:write')).toBe(false);
    expect(hasScope(undefined, 'activity:write')).toBe(false);
    expect(hasScope('', 'activity:write')).toBe(false);
  });
});
