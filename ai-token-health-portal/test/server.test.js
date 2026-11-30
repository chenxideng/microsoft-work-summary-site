import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT, jwtVerify } from 'jose';
import { createApp, validateIdentity } from '../server.js';
import { generateDemo } from '../demo.js';

const now = new Date('2026-11-09T01:00:00Z');
const quiet = { warn() {}, error() {} };
async function withServer(options, fn) {
  const server = createApp({ now: () => now, logger: quiet, ...options }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
}

test('public demo works but private routes require authentication', async () => {
  await withServer({ env: {} }, async base => {
    const demo = await fetch(`${base}/api/demo/dashboard`);
    assert.equal(demo.status, 200);
    const body = await demo.json();
    assert.equal(body.mode, 'demo');
    assert.equal(body.apps.length, 6);
    assert.equal(demo.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(`${base}/api/live/dashboard`)).status, 401);
    assert.equal((await fetch(`${base}/api/live/assistant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"question":"cost"}' })).status, 401);
    assert.equal((await fetch(`${base}/api/live/dashboard`, { headers: { Authorization: 'Bearer fixture' } })).status, 503);
    const health = await (await fetch(`${base}/healthz`)).json();
    assert.equal(health.database, 'not_configured');
    assert.equal(health.authenticationConfigured, false);
  });
});
test('request shape failures return explicit status rather than empty success', async () => {
  await withServer({ env: {} }, async base => {
    assert.equal((await fetch(`${base}/api/demo/dashboard?days=14`)).status, 400);
    assert.equal((await fetch(`${base}/api/demo/dashboard?tenant=other`)).status, 400);
    assert.equal((await fetch(`${base}/api/demo/dashboard?application=A&application=B`)).status, 400);
    assert.equal((await fetch(`${base}/api/not-found`)).status, 404);
    for (const body of [{ question: '' }, { question: 'a'.repeat(501) }, { question: 'cost', language: 'fr' }]) {
      assert.equal((await fetch(`${base}/api/demo/assistant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, 400);
    }
    const answer = await fetch(`${base}/api/demo/assistant?department=Finance`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'worst efficiency' }) });
    assert.equal(answer.status, 200);
    assert.match((await answer.json()).answer, /Document Intelligence/);
  });
});
test('prefixed deployment serves the same API and avoids root-route interception', async () => {
  await withServer({ env: { BASE_PATH: '/ai-finops' } }, async base => {
    assert.equal((await fetch(`${base}/ai-finops/api/demo/dashboard`)).status, 200);
    assert.equal((await fetch(`${base}/api/demo/dashboard`)).status, 404);
    assert.equal((await (await fetch(`${base}/ai-finops/api/config`)).json()).basePath, '/ai-finops');
    const liveRedirect = await fetch(`${base}/ai-finops/live`, { redirect: 'manual' });
    assert.equal(liveRedirect.status, 308);
    assert.equal(liveRedirect.headers.get('location'), '/ai-finops/live/');
    assert.equal((await fetch(`${base}/ai-finops/live/`, { redirect: 'manual' })).status, 200);
  });
});
test('signed fixture tokens enforce issuer, audience, expiration, tenant and scope', async () => {
  const env = { ENTRA_TENANT_ID: 'tenant-a', ENTRA_CLIENT_ID: 'web-app', ENTRA_API_AUDIENCE: 'usage-api', ENTRA_API_SCOPE: 'api://usage-api/usage.read', FABRIC_SQL_SERVER: 'fixture.invalid', FABRIC_SQL_DATABASE: 'fixture' };
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const issuer = 'https://login.microsoftonline.com/tenant-a/v2.0';
  const sign = (payload, aud = 'usage-api', iss = issuer, expiry = '1h') => new SignJWT(payload).setProtectedHeader({ alg: 'RS256' }).setIssuedAt().setIssuer(iss).setAudience(aud).setExpirationTime(expiry).sign(privateKey);
  const verifyToken = async token => (await jwtVerify(token, publicKey, { audience: env.ENTRA_API_AUDIENCE, issuer, algorithms: ['RS256'] })).payload;
  let identity;
  await withServer({ env, verifyToken, readFabric: async who => { identity = who; return { rows: generateDemo(now).filter(r => r.id === 'marketing'), updatedAt: now.toISOString() }; } }, async base => {
    for (const [token, status] of [
      [await sign({ tid: 'tenant-a', oid: 'owner-a', scp: 'usage.read' }), 200],
      [await sign({ tid: 'tenant-b', oid: 'owner-a', scp: 'usage.read' }), 403],
      [await sign({ tid: 'tenant-a', oid: 'owner-a', scp: 'different.read' }), 403],
      [await sign({ tid: 'tenant-a', oid: 'owner-a', scp: 'usage.read' }, 'other-api'), 401],
      [await sign({ tid: 'tenant-a', oid: 'owner-a', scp: 'usage.read' }, 'usage-api', 'https://wrong-issuer'), 401],
      [await sign({ tid: 'tenant-a', oid: 'owner-a', scp: 'usage.read' }, 'usage-api', issuer, -1), 401],
      ['bad-token', 401]
    ]) {
      const response = await fetch(`${base}/api/live/dashboard`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, status);
      if (status === 200) { const d = await response.json(); assert.equal(d.mode, 'live'); assert.equal(d.apps.length, 1); }
    }
    assert.deepEqual(identity, { tid: 'tenant-a', oid: 'owner-a', admin: false });
    const health = await (await fetch(`${base}/healthz`)).json();
    assert.equal(health.database, 'connected');
  });
});
test('application scope cannot be escalated using query parameters', async () => {
  const env = { ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'web', ENTRA_API_AUDIENCE: 'api', ENTRA_API_SCOPE: 'usage.read', FABRIC_SQL_SERVER: 'fixture', FABRIC_SQL_DATABASE: 'fixture' };
  let identity;
  await withServer({ env, verifyToken: async () => ({ tid: 't', oid: 'owner', scp: 'usage.read' }), readFabric: async who => { identity = who; return { rows: [], updatedAt: null }; } }, async base => {
    const headers = { Authorization: 'Bearer fixture' };
    assert.equal((await fetch(`${base}/api/live/dashboard?admin=true`, { headers })).status, 400);
    const d = await (await fetch(`${base}/api/live/dashboard?application=Other`, { headers })).json();
    assert.equal(d.apps.length, 0);
    assert.equal(d.updatedAt, null);
    assert.deepEqual(identity, { tid: 't', oid: 'owner', admin: false });
  });
  assert.equal(validateIdentity({ tid: 't', oid: 'owner', roles: ['Usage.Admin'] }, env).admin, true);
});
test('Fabric outage returns failure, never fabricated live success', async () => {
  const env = { ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'web', ENTRA_API_AUDIENCE: 'api', ENTRA_API_SCOPE: 'usage.read', FABRIC_SQL_SERVER: 'fixture', FABRIC_SQL_DATABASE: 'fixture' };
  await withServer({ env, verifyToken: async () => ({ tid: 't', oid: 'o', scp: 'usage.read' }), readFabric: async () => { throw new Error('Sensitive internal DB detail'); } }, async base => {
    const response = await fetch(`${base}/api/live/dashboard`, { headers: { Authorization: 'Bearer fixture' } });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.match(body.error, /No demo fallback/);
    assert.ok(!JSON.stringify(body).includes('Sensitive'));
    assert.equal((await (await fetch(`${base}/healthz`)).json()).database, 'unavailable');
    assert.equal((await fetch(`${base}/api/demo/dashboard`)).status, 200);
  });
});
