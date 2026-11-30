import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashPortalPassword, parsePortalVerifier, safePortalReturnTo } from '../portal-auth.js';
import { createApp } from '../server.js';

const password = 'Fixture-only-password-for-tests!';
const verifier = await hashPortalPassword(password);
const env = { PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'admin', PORTAL_LOGIN_PASSWORD_HASH: verifier };
const quiet = { warn() {}, error() {} };
const jsonHeaders = origin => ({ Origin: origin, 'Content-Type': 'application/json', 'X-Portal-Request': '1' });
const sessionCookie = response => response.headers.getSetCookie().find(s => s.includes('aict-portal-session=')).split(';')[0];

async function withServer(options, fn) {
  const server = createApp({ env, logger: quiet, ...options }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`, root = `${origin}${options?.env?.BASE_PATH || ''}`;
  const login = (values = {}, headers = {}) => fetch(`${root}/api/portal/login`, {
    method: 'POST', headers: { ...jsonHeaders(origin), ...headers }, body: JSON.stringify({ username: 'admin', password, ...values })
  });
  try { await fn({ origin, root, login }); }
  finally { await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
}

test('strict scrypt credential format is salted, asynchronous and compatible with stdin CLI', async () => {
  const parsed = parsePortalVerifier(verifier);
  assert.equal(parsed.salt.length, 16); assert.equal(parsed.key.length, 64);
  assert.notEqual(await hashPortalPassword(password), verifier);
  for (const value of ['', undefined, verifier.replace('16384', '1048576'), verifier.replace('$8$', '$9$'),
    verifier + '=', verifier.slice(0, -1), verifier.replace('scrypt', 'plaintext')]) assert.throws(() => parsePortalVerifier(value));
  for (const invalid of ['', null, 'x'.repeat(1025), '漢'.repeat(342)]) await assert.rejects(hashPortalPassword(invalid));
  const cli = fileURLToPath(new URL('../portal-credentials.js', import.meta.url));
  const result = spawnSync(process.execPath, [cli], { input: `${password}\n`, encoding: 'utf8' });
  assert.equal(result.status, 0); parsePortalVerifier(result.stdout.trim());
  assert.ok(!result.stdout.includes(password)); assert.equal(result.stderr, '');
  const args = spawnSync(process.execPath, [cli, 'fixture-not-a-real-secret'], { input: '', encoding: 'utf8' });
  assert.equal(args.status, 1); assert.ok(!args.stderr.includes('fixture-not-a-real-secret'));
});

test('required, partial and malformed configuration fails startup closed; empty configuration preserves Demo', async () => {
  for (const config of [{ PORTAL_LOGIN_REQUIRED: 'true' }, { PORTAL_LOGIN_USERNAME: 'admin' },
    { PORTAL_LOGIN_PASSWORD_HASH: verifier }, { ...env, PORTAL_LOGIN_PASSWORD_HASH: 'bad' },
    { ...env, PORTAL_LOGIN_USERNAME: 'bad username' }, { PORTAL_LOGIN_REQUIRED: 'yes' },
    { ...env, NODE_ENV: 'production', AZURE_PORTAL_ORIGIN: 'http://localhost' }]) {
    assert.throws(() => createApp({ env: config }), /PORTAL|Portal/);
  }
  await withServer({ env: {} }, async ({ root }) => {
    assert.equal((await fetch(`${root}/api/demo/dashboard`)).status, 200);
    const body = await (await fetch(`${root}/api/portal/session`)).json();
    assert.deepEqual(body, { enabled: false, authenticated: false, loginPath: '/login/', expiresAt: null });
  });
});

test('all dashboard HTML and data API surfaces are gated, with only health, login and auth bootstrap public', async () => {
  await withServer({}, async ({ root }) => {
    for (const route of ['/', '/index.html', '/live', '/live/', '/live/index.html']) {
      const response = await fetch(root + route, { redirect: 'manual' });
      assert.equal(response.status, 303, route); assert.match(response.headers.get('location'), /^\/login\/\?returnTo=/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    for (const route of ['/api/config', '/api/demo/dashboard', '/api/demo/alerts', '/api/live/dashboard',
      '/api/azure/session', '/api/azure/subscriptions', '/api/azure/alerts', '/api/azure/login', '/api/missing']) {
      const response = await fetch(root + route, { headers: { Authorization: 'Bearer fixture', Cookie: 'aict-portal-session=forged' } });
      assert.equal(response.status, 401, route);
      assert.equal(response.headers.get('x-portal-login-required'), '1');
      assert.equal((await response.json()).code, 'portal-login-required');
    }
    for (const route of ['/api/demo/assistant', '/api/demo/alerts/preview', '/api/azure/alerts', '/api/azure/logout']) {
      assert.equal((await fetch(root + route, { method: 'POST', headers: jsonHeaders(root), body: '{}' })).status, 401);
    }
    assert.equal((await fetch(`${root}/healthz`)).status, 200);
    assert.equal((await fetch(`${root}/api/portal/session`)).status, 200);
    const login = await fetch(`${root}/login/`);
    assert.equal(login.status, 200); assert.equal(login.headers.get('cache-control'), 'no-store');
    assert.equal(login.headers.get('x-frame-options'), 'DENY');
    assert.ok(!(await login.text()).includes(verifier));
  });
});

test('login uses generic failures, rotates opaque sessions, and does not grant cloud access', async () => {
  await withServer({}, async ({ root, login }) => {
    const wrongPassword = await login({ password: 'wrong-fixture' }), wrongUsername = await login({ username: 'other' });
    assert.equal(wrongPassword.status, 401); assert.equal(wrongUsername.status, 401);
    assert.deepEqual(await wrongPassword.json(), await wrongUsername.json());
    assert.equal(wrongPassword.headers.getSetCookie().length, 0);
    const accepted = await login();
    assert.equal(accepted.status, 200);
    const setCookie = accepted.headers.getSetCookie()[0], cookie = sessionCookie(accepted);
    assert.match(setCookie, /HttpOnly; SameSite=Lax; Max-Age=28800/);
    assert.match(setCookie, /Path=\//); assert.ok(!setCookie.includes(password)); assert.ok(!setCookie.includes('admin'));
    assert.match(cookie, /^aict-portal-session=[A-Za-z0-9_-]{43}$/);
    const headers = { Cookie: cookie };
    const session = await (await fetch(`${root}/api/portal/session`, { headers })).json();
    assert.equal(session.authenticated, true); assert.ok(session.expiresAt);
    assert.ok(!JSON.stringify(session).includes(cookie.split('=')[1]));
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers })).status, 200);
    assert.equal((await fetch(`${root}/api/live/dashboard`, { headers })).status, 401);
    assert.equal((await fetch(`${root}/api/azure/dashboard`, { headers })).status, 401);
    assert.equal((await (await fetch(`${root}/api/azure/session`, { headers })).json()).authenticated, false);
    const rotated = await login({}, headers);
    assert.notEqual(sessionCookie(rotated), cookie);
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers })).status, 401);
    const duplicate = `${sessionCookie(rotated)}; ${sessionCookie(rotated)}`;
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers: { Cookie: duplicate } })).status, 401);
  });
});

test('same-origin custom-header JSON protection and strict input shapes apply to login/logout', async () => {
  await withServer({}, async ({ root, login }) => {
    for (const headers of [{ Origin: 'https://evil.invalid' }, { Origin: '' }, { 'X-Portal-Request': '' },
      { 'Content-Type': 'text/plain' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      assert.equal((await login({}, headers)).status, 403);
      assert.equal((await fetch(`${root}/api/portal/logout`, { method: 'POST', headers: { ...jsonHeaders(root), ...headers }, body: '{}' })).status, 403);
    }
    for (const values of [{ username: [] }, { username: '' }, { username: 'a'.repeat(65) }, { password: {} },
      { password: '漢'.repeat(342) }, { password: '' }, { admin: true }, { returnTo: [] }]) assert.equal((await login(values)).status, 400);
    const malformed = await fetch(`${root}/api/portal/login`, { method: 'POST', headers: jsonHeaders(root), body: '{' });
    assert.equal(malformed.status, 400); assert.ok(!(await malformed.text()).includes(password));
    for (const body of ['[]', '{"admin":true}', 'null']) assert.equal((await fetch(`${root}/api/portal/logout`, {
      method: 'POST', headers: jsonHeaders(root), body
    })).status, 400);
    const tooBig = await login({ password: 'x'.repeat(9000) });
    assert.equal(tooBig.status, 413);
  });
});

test('absolute session expiry, logout revocation and no caching survive repeated access', async () => {
  let time = Date.now();
  await withServer({ portalAuthOptions: { clock: () => time, sessionMs: 2000 } }, async ({ root, login }) => {
    let response = await login(), cookie = sessionCookie(response);
    time += 1500;
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers: { Cookie: cookie } })).status, 200);
    time += 500;
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers: { Cookie: cookie } })).status, 401);
    response = await login(); cookie = sessionCookie(response);
    const logout = await fetch(`${root}/api/portal/logout`, { method: 'POST', headers: { ...jsonHeaders(root), Cookie: cookie }, body: '{}' });
    assert.equal(logout.status, 200); assert.equal(logout.headers.get('cache-control'), 'no-store');
    assert.ok(logout.headers.getSetCookie().some(c => c.includes('aict-portal-session=;') && c.includes('Max-Age=0')));
    assert.ok(logout.headers.getSetCookie().some(c => c.includes('aict-session=;')));
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers: { Cookie: cookie } })).status, 401);
  });
});

test('HTTPS proxy cookies are Secure, HttpOnly, SameSite=Lax and BASE_PATH scoped', async () => {
  await withServer({ env: { ...env, BASE_PATH: '/ai-finops', AZURE_PORTAL_ORIGIN: 'https://portal.example' } }, async ({ root, login }) => {
    const response = await login({ returnTo: '/ai-finops/live/?scoutTheme=dark#sources' }, { Origin: 'https://portal.example', 'X-Forwarded-Proto': 'https' });
    assert.equal(response.status, 200);
    assert.match(response.headers.getSetCookie()[0], /^__Secure-aict-portal-session=.*Path=\/ai-finops\/; HttpOnly; SameSite=Lax; Max-Age=28800; Secure$/);
    assert.equal((await response.json()).returnTo, '/ai-finops/live/?scoutTheme=dark#sources');
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000');
    const redirect = await fetch(`${root}/?view=alerts`, { redirect: 'manual' });
    assert.equal(new URL(redirect.headers.get('location'), root).pathname, '/ai-finops/login/');
    assert.equal((await fetch(`${root}/api/demo/dashboard`, { headers: { Cookie: sessionCookie(response) } })).status, 200);
  });
});

test('deep links are retained but redirect tricks, foreign paths and OAuth secrets are rejected', async () => {
  for (const value of ['https://evil.invalid', '//evil.invalid', '/\\evil.invalid', '/ai-finops/../live/', '/ai-finops/%2f%2fevil',
    '/ai-finops/%252f%252fevil', '/ai-finops/live/%5c', '/ai-finops-evil/', '/ai-finops/login/', '/ai-finops/api/config',
    '/ai-finops/live/?code=fixture-code', '/ai-finops/?%73tate=fixture-state', '/ai-finops/#access_token=fixture',
    '/ai-finops/\r\nLocation:evil', ['/ai-finops/']]) assert.equal(safePortalReturnTo(value, '/ai-finops'), '/ai-finops/', String(value));
  assert.equal(safePortalReturnTo('/ai-finops/?view=alerts&scoutTheme=dark#details', '/ai-finops'), '/ai-finops/?view=alerts&scoutTheme=dark#details');
  await withServer({}, async ({ root, login }) => {
    const result = await login({ returnTo: '//evil.invalid' });
    assert.equal((await result.json()).returnTo, '/');
    const callback = await fetch(`${root}/api/azure/callback?code=fixture-sensitive-code&state=fixture-sensitive-state`, { redirect: 'manual' });
    assert.equal(callback.status, 303);
    assert.equal(new URL(callback.headers.get('location'), root).searchParams.get('returnTo'), '/live/');
    assert.ok(!callback.headers.get('location').includes('sensitive'));
  });
});

test('brute-force attempts are bounded and expire without unbounded bucket growth', async () => {
  let time = Date.now(), derivations = 0;
  await withServer({ portalAuthOptions: { clock: () => time, maxAttempts: 2, attemptWindowMs: 1000,
    hash: async () => { derivations++; return Buffer.alloc(64); } } }, async ({ login }) => {
    assert.equal((await login()).status, 401); assert.equal((await login()).status, 401);
    const limited = await login(); assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60'); assert.equal(derivations, 2);
    time += 1000;
    assert.equal((await login()).status, 401); assert.equal(derivations, 3);
  });
  await withServer({ portalAuthOptions: { maxBuckets: 0 } }, async ({ login }) => assert.equal((await login()).status, 429));
});

test('expensive hashes and live session capacity are capped; expired sessions free capacity', async () => {
  let release, started;
  const pending = new Promise(resolve => { release = resolve; }), hashing = new Promise(resolve => { started = resolve; });
  await withServer({ portalAuthOptions: { maxConcurrent: 1, hash: async () => { started(); await pending; return parsePortalVerifier(verifier).key; } } },
    async ({ login }) => {
      const first = login(); await hashing;
      try { assert.equal((await login()).status, 429); }
      finally { release(); }
      assert.equal((await first).status, 200);
    });
  let time = Date.now();
  await withServer({ portalAuthOptions: { maxSessions: 1, clock: () => time, sessionMs: 1000 } }, async ({ login }) => {
    assert.equal((await login()).status, 200); assert.equal((await login()).status, 429);
    time += 1000; assert.equal((await login()).status, 200);
  });
});

test('portal login preserves Entra tenant/scope authorization instead of turning admin into cloud admin', async () => {
  const config = { ...env, ENTRA_TENANT_ID: 'fixture-tenant', ENTRA_CLIENT_ID: 'fixture-client', ENTRA_API_AUDIENCE: 'fixture-api', ENTRA_API_SCOPE: 'usage.read' };
  await withServer({ env: config, verifyToken: async token => token === 'wrong-tenant'
    ? { tid: 'other', oid: 'fixture-owner', scp: 'usage.read' } : { tid: 'fixture-tenant', oid: 'fixture-owner', scp: 'other.read' } }, async ({ root, login }) => {
    const response = await login(), Cookie = sessionCookie(response);
    for (const token of ['wrong-tenant', 'wrong-scope']) {
      assert.equal((await fetch(`${root}/api/live/dashboard`, { headers: { Cookie, Authorization: `Bearer ${token}` } })).status, 403);
    }
    assert.equal((await fetch(`${root}/api/azure/alerts`, { headers: { Cookie } })).status, 401);
  });
});

test('existing Entra callback works behind portal login and portal logout revokes delegated access', async () => {
const tenant = '11111111-1111-4111-8111-111111111111', client = '22222222-2222-4222-8222-222222222222';
let nonce;
const config = { ...env, AZURE_PORTAL_ORIGIN: 'http://localhost', AZURE_PORTAL_CLIENT_ID: client,
  AZURE_PORTAL_PRIVATE_KEY_PATH: 'fixture-only', AZURE_PORTAL_CERTIFICATE_PATH: 'fixture-only' };
await withServer({ env: config, azureAuthOptions: {
  signAssertion: async () => 'fixture-only',
  verifyIdToken: async () => ({ tid: tenant, oid: '33333333-3333-4333-8333-333333333333', aud: client,
    nonce, iss: `https://login.microsoftonline.com/${tenant}/v2.0`, exp: Math.floor(Date.now() / 1000) + 3600 }),
  fetcher: async () => new Response(JSON.stringify({ access_token: 'fixture-azure-token', id_token: 'fixture-id-token',
    expires_in: 3600, scope: 'https://management.azure.com/user_impersonation' }), { headers: { 'Content-Type': 'application/json' } })
} }, async ({ root, login }) => {
  const signedIn = await login({}, { Origin: 'http://localhost' }), portalCookie = sessionCookie(signedIn);
  const begin = await fetch(`${root}/api/azure/login`, { headers: { Cookie: portalCookie }, redirect: 'manual' });
  assert.equal(begin.status, 302);
  const url = new URL(begin.headers.get('location')); nonce = url.searchParams.get('nonce');
  const transaction = begin.headers.getSetCookie()[0].split(';')[0];
  const callback = await fetch(`${root}/api/azure/callback?code=fixture-code&state=${url.searchParams.get('state')}`, {
    headers: { Cookie: `${portalCookie}; ${transaction}` }, redirect: 'manual'
  });
  assert.equal(callback.status, 303); assert.equal(callback.headers.get('location'), '/live/');
  const azureCookie = callback.headers.getSetCookie().find(c => c.startsWith('aict-session=')).split(';')[0];
  const Cookie = `${portalCookie}; ${azureCookie}`;
  assert.equal((await (await fetch(`${root}/api/azure/session`, { headers: { Cookie } })).json()).authenticated, true);
  const logout = await fetch(`${root}/api/portal/logout`, { method: 'POST',
    headers: { ...jsonHeaders('http://localhost'), Cookie }, body: '{}' });
  assert.equal(logout.status, 200);
  const next = await login({}, { Origin: 'http://localhost' });
  assert.equal((await (await fetch(`${root}/api/azure/session`, {
    headers: { Cookie: `${sessionCookie(next)}; ${azureCookie}` }
  })).json()).authenticated, false);
});
});

test('compiled browser assets contain no credential helper, verifier or fixture password', () => {
const folder = new URL('../dist/assets/', import.meta.url);
for (const filename of readdirSync(folder).filter(name => /\.(js|css)$/.test(name))) {
  const source = readFileSync(new URL(filename, folder), 'utf8');
  for (const value of [password, verifier, 'PORTAL_LOGIN_PASSWORD_HASH', 'hashPortalPassword', 'scrypt$16384$8$1$']) {
    assert.ok(!source.includes(value), `${filename} contains a server-only credential marker`);
  }
}
});

test('malformed credential bodies and internal failures never echo passwords or verifiers to responses/logs', async () => {
const logs = [];
await withServer({ logger: { warn: (...args) => logs.push(args), error: (...args) => logs.push(args) },
  portalAuthOptions: { hash: async () => { throw new Error(`${password} ${verifier}`); } } }, async ({ root, login }) => {
  const malformed = await fetch(`${root}/api/portal/login`, {
    method: 'POST', headers: jsonHeaders(root), body: `{"password":"${password}","username":`
  });
  assert.equal(malformed.status, 400);
  const failed = await login(); assert.equal(failed.status, 500);
  const evidence = `${await malformed.text()} ${await failed.text()} ${JSON.stringify(logs)}`;
  assert.ok(!evidence.includes(password)); assert.ok(!evidence.includes(verifier));
});
});
