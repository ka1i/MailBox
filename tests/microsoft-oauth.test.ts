import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MicrosoftOAuthClient, getMicrosoftConfig } from '../src/lib/imap/microsoft-oauth';

const config = { clientId: 'test-client' };
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const tokens = { access_token: 'access', refresh_token: 'refresh', token_type: 'Bearer', expires_in: 3600, scope: 'https://outlook.office.com/IMAP.AccessAsUser.All' };
const grant = { device_code: 'private-device-code', user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 5, message: 'Do not forward provider messages' };
const unavailable = { code: 'oauth_unavailable', message: 'oauth_unavailable' };

for (const [type, tenant] of [['personal', 'consumers'], ['organization', 'organizations']] as const) {
  test(`device authorization uses fixed ${tenant} endpoint and public-client scopes`, async () => {
    const client = new MicrosoftOAuthClient(config, async (url, init) => {
      assert.equal(String(url), `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/devicecode`);
      assert.equal(init?.method, 'POST');
      assert.equal(init?.redirect, 'error');
      assert.equal(init?.cache, 'no-store');
      assert.ok(init?.signal);
      assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init?.body))), {
        client_id: 'test-client', scope: 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
      });
      return response(grant);
    }, () => new Date(1000)).forAccountType(type);
    assert.equal(client.clientId, 'test-client');
    assert.deepEqual(await client.beginDeviceAuthorization(), {
      deviceCode: 'private-device-code', userCode: 'ABCD-EFGH', verificationUri: 'https://microsoft.com/devicelogin', expiresAt: 901000, intervalSeconds: 5,
    });
  });
}

test('poll exchanges the private device code without secrets or redirect parameters', async () => {
  const client = new MicrosoftOAuthClient(config, async (url, init) => {
    assert.equal(String(url), 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init?.body))), {
      client_id: 'test-client', scope: 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: 'private-device-code',
    });
    return response(tokens);
  }, () => new Date(0));
  assert.deepEqual(await client.pollDeviceAuthorization('private-device-code'), { status: 'authorized', tokens: { version: 1, accessToken: 'access', refreshToken: 'refresh', expiresAt: 3600000 } });
});

for (const [error, expected] of [['authorization_pending', 'pending'], ['slow_down', 'slow_down']] as const) {
  test(`${error} is a polling state`, async () => {
    const client = new MicrosoftOAuthClient(config, async () => response({ error, error_description: 'private' }, 400));
    assert.deepEqual(await client.pollDeviceAuthorization('device'), { status: expected });
  });
}
for (const [error, code] of [['authorization_declined', 'oauth_cancelled'], ['access_denied', 'oauth_cancelled'], ['expired_token', 'oauth_expired'], ['bad_verification_code', 'oauth_invalid'], ['invalid_grant', 'oauth_invalid'], ['unknown', 'oauth_unavailable']] as const) {
  test(`poll sanitizes ${error}`, async () => {
    await assert.rejects(new MicrosoftOAuthClient(config, async () => response({ error, error_description: 'private-token' }, 400)).pollDeviceAuthorization('device'), { code, message: code });
  });
}

test('refresh has no secret and preserves an unrotated refresh token', async () => {
  const client = new MicrosoftOAuthClient(config, async (url, init) => {
    assert.equal(String(url), 'https://login.microsoftonline.com/organizations/oauth2/v2.0/token');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init?.body))), {
      client_id: 'test-client', scope: 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access', grant_type: 'refresh_token', refresh_token: 'old-refresh',
    });
    return response({ ...tokens, refresh_token: undefined });
  }, () => new Date(0)).forAccountType('organization');
  assert.deepEqual(await client.refresh('old-refresh'), { version: 1, accessToken: 'access', refreshToken: 'old-refresh', expiresAt: 3600000 });
});
for (const error of ['invalid_grant', 'interaction_required']) {
  test(`refresh maps ${error} to reauthorization`, async () => {
    await assert.rejects(new MicrosoftOAuthClient(config, async () => response({ error }, 400)).refresh('old-refresh'), { code: 'reauthorization_required' });
  });
}
for (const [name, invalid] of Object.entries({ type: { ...tokens, token_type: 'Basic' }, expiry: { ...tokens, expires_in: -1 }, longExpiry: { ...tokens, expires_in: 86401 }, fractionalExpiry: { ...tokens, expires_in: 1.5 }, access: { ...tokens, access_token: '' }, whitespaceToken: { ...tokens, access_token: 'private token' }, scope: { ...tokens, scope: 'User.Read' }, refresh: { ...tokens, refresh_token: undefined }, oversizedToken: { ...tokens, access_token: 'a'.repeat(32769) } })) {
  test(`rejects invalid token ${name}`, async () => {
    await assert.rejects(new MicrosoftOAuthClient(config, async () => response(invalid)).pollDeviceAuthorization('device'), unavailable);
  });
}
for (const [name, invalid] of Object.entries({ code: { ...grant, device_code: '' }, userCode: { ...grant, user_code: 'bad\ncode' }, longUserCode: { ...grant, user_code: 'a'.repeat(129) }, expiry: { ...grant, expires_in: 0 }, longExpiry: { ...grant, expires_in: 86401 }, interval: { ...grant, interval: -1 }, fractionalInterval: { ...grant, interval: 1.5 }, longInterval: { ...grant, interval: 301 } })) {
  test(`rejects invalid device grant ${name}`, async () => {
    await assert.rejects(new MicrosoftOAuthClient(config, async () => response(invalid)).beginDeviceAuthorization(), unavailable);
  });
}
for (const verification_uri of ['http://microsoft.com/devicelogin', 'https://evil.example/devicelogin', 'https://microsoft.com.evil.example/devicelogin', 'https://microsoft.com/other', 'https://user@microsoft.com/devicelogin', 'https://microsoft.com/devicelogin?redirect=evil', 'https://microsoft.com/devicelogin#private', 'https://microsoft.com:444/devicelogin', 'javascript:alert(1)', 'https://microsoft.com/devicelogin?']) {
  test(`rejects unsafe verification URI ${verification_uri}`, async () => {
    await assert.rejects(new MicrosoftOAuthClient(config, async () => response({ ...grant, verification_uri })).beginDeviceAuthorization(), unavailable);
  });
}
for (const interval of [undefined, 1, 5]) {
  test(`polling interval ${interval} receives five second minimum`, async () => {
    assert.equal((await new MicrosoftOAuthClient(config, async () => response({ ...grant, interval })).beginDeviceAuthorization()).intervalSeconds, 5);
  });
}

test('invalid outbound credentials fail before making requests', async () => {
  let requested = false;
  const client = new MicrosoftOAuthClient(config, async () => { requested = true; return response(tokens); });
  await assert.rejects(client.pollDeviceAuthorization(''), { code: 'oauth_invalid' });
  await assert.rejects(client.refresh('bad\nrefresh'), { code: 'oauth_invalid' });
  assert.equal(requested, false);
});

test('network, malformed, missing-body, oversized and streamed responses fail without leaking provider details', async () => {
  for (const fetcher of [
    async () => { throw Error('private'); },
    async () => new Response('{not-json'),
    async () => new Response(null),
    async () => response(null),
    async () => response([]),
    async () => new Response('x'.repeat(65537)),
    async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(32768)); controller.enqueue(new Uint8Array(32769)); controller.close(); } })),
  ]) {
    await assert.rejects(new MicrosoftOAuthClient(config, fetcher).beginDeviceAuthorization(), unavailable);
  }
});

for (const operation of ['fetch', 'body'] as const) {
  test(`ten second deadline bounds stalled ${operation} even when abort is ignored`, async t => {
    let expire: () => void = () => assert.fail('Timeout must be installed');
    const originalTimeout = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', ((callback: () => void, delay: number) => {
      assert.equal(delay, 10000);
      expire = callback;
      return originalTimeout(() => {}, 60000);
    }) as typeof setTimeout);
    let signal: AbortSignal | null | undefined;
    const client = new MicrosoftOAuthClient(config, async (_url, init) => {
      signal = init?.signal;
      return operation === 'fetch' ? new Promise<Response>(() => {}) : new Response(new ReadableStream({ pull() { return new Promise(() => {}); } }));
    });
    const outcome = assert.rejects(client.beginDeviceAuthorization(), unavailable);
    await Promise.resolve();
    expire();
    await outcome;
    assert.equal(signal?.aborted, true);
  });
}

test('application configuration uses explicit release default or optional public ID override without requiring a secret', t => {
  const saved = process.env.MICROSOFT_CLIENT_ID;
  const secret = process.env.MICROSOFT_CLIENT_SECRET;
  t.after(() => {
    if (saved === undefined) delete process.env.MICROSOFT_CLIENT_ID; else process.env.MICROSOFT_CLIENT_ID = saved;
    if (secret === undefined) delete process.env.MICROSOFT_CLIENT_SECRET; else process.env.MICROSOFT_CLIENT_SECRET = secret;
  });
  delete process.env.MICROSOFT_CLIENT_ID;
  delete process.env.MICROSOFT_CLIENT_SECRET;
  assert.equal(getMicrosoftConfig(), null);
  process.env.MICROSOFT_CLIENT_ID = '  product-public-client  ';
  assert.deepEqual(getMicrosoftConfig(), { clientId: 'product-public-client' });
  process.env.MICROSOFT_CLIENT_ID = 'invalid client';
  assert.equal(getMicrosoftConfig(), null);
  process.env.MICROSOFT_CLIENT_ID = ' ';
  assert.equal(getMicrosoftConfig(), null);
});
