import { describe, expect, it } from 'vitest';
import { ServerAnimoRankAPI } from '$lib/api/server';
import { Server } from '$lib/server';
import FunctionTesterServerPlugin, { readSessionToken } from './server';

describe('function tester plugin', () => {
  it('rejects a run request without a session cookie', async () => {
    await new FunctionTesterServerPlugin().init(new ServerAnimoRankAPI('function-tester'));
    const app = await new Server().prepareApp();

    const response = await app.inject({
      method: 'POST',
      url: '/plugin-api/function-tester/run',
      payload: {}
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'Unauthorized' });
  });
});

describe('readSessionToken', () => {
  it('prefers the secure session cookie when both are present', () => {
    expect(
      readSessionToken('other=value; authjs.session-token=plain-token; __Secure-authjs.session-token=secure-token')
    ).toBe('secure-token');
  });

  it('falls back to the non-secure session cookie', () => {
    expect(readSessionToken('other=value; authjs.session-token=plain-token')).toBe('plain-token');
  });

  it('URL-decodes cookie values', () => {
    expect(readSessionToken('authjs.session-token=a%2Fb%3Dc')).toBe('a/b=c');
  });

  it('returns undefined when no session cookie is present', () => {
    expect(readSessionToken(undefined)).toBeUndefined();
    expect(readSessionToken('other=value')).toBeUndefined();
    expect(readSessionToken('')).toBeUndefined();
  });
});
