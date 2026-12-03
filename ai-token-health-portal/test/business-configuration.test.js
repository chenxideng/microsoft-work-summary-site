import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { businessConfigurationTemplate, configurationError, validateBusinessConfiguration } from '../business-configuration.js';
import { createBusinessConfigurationStore } from '../business-configuration-store.js';
import { buildDashboard } from '../analytics.js';
import { generateDemo } from '../demo.js';
import { createApp } from '../server.js';
import { createControlStore } from '../control-store.js';
import { hashPortalPassword } from '../portal-auth.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const owner = '22222222-2222-4222-8222-222222222222';
const client = '33333333-3333-4333-8333-333333333333';
const identity = { tenantId: tenant, objectId: owner };
const password = 'Synthetic-business-config-password!A1';
const passwordHash = await hashPortalPassword(password);
const cookie = response => response.headers.getSetCookie().filter(value => !value.includes('Max-Age=0'))
  .map(value => value.split(';')[0]).join('; ');

test('business configuration rejects secrets, identity overrides, invalid weights/ranges and duplicate app/model overrides', () => {
  const valid = businessConfigurationTemplate();
  const cases = [
    { ...valid, tenantId: owner }, { ...valid, clientSecret: 'never-store' },
    { ...valid, health: { ...valid.health, healthyScore: 60, watchScore: 65 } },
    { ...valid, health: { ...valid.health, weights: { cost: 0.9, reliability: 0.2, model: 0.3, governance: 0.4 } } },
    { ...valid, optimization: { ...valid.optimization, smallerModelFraction: 2 } },
    { ...valid, health: { ...valid.health, cost: { ...valid.health.cost, cacheTarget: 0 } } },
    { ...valid, models: [{ name: 'model', inputRate: 1, cacheRate: 2 }] },
    { ...valid, models: [{ name: 'model', inputRate: 1 }, { name: 'model', inputRate: 2 }] },
    { ...valid, applications: [{ id: 'app', costUSD: 0 }] },
    { ...valid, applications: [{ id: 'app', smallerModelEligible: 'false' }] }
  ];
  assert.deepEqual(validateBusinessConfiguration(valid), valid);
  for (const candidate of cases) assert.throws(() => validateBusinessConfiguration(candidate), error => error.status === 400);
});

test('Fabric planning parameters affect live estimates but never rewrite usage/cost observations or the Demo', () => {
  const now = new Date('2026-11-09T01:00:00Z');
  const rows = generateDemo(now);
  const original = JSON.stringify(rows);
  const configuration = businessConfigurationTemplate();
  configuration.usdHkdRate = 8;
  configuration.applications = [{ id: 'marketing', budgetHKD: 12345, smallerModelEligible: false }];
  configuration.models = [{ name: rows.find(row => row.id === 'marketing').model, inputRate: 10, cacheRate: 1 }];
  Object.assign(configuration.optimization, {
    smallerModelFraction: 0, promptFraction: 0, cacheTarget: 0, untrackedDevelopmentFraction: 0
  });
  const before = buildDashboard(rows, { days: 30 }, { now, mode: 'live' });
  const actual = buildDashboard(rows, { days: 30 }, { now, mode: 'live', configuration });
  assert.equal(JSON.stringify(rows), original);
  assert.equal(actual.overview.monthTokens, before.overview.monthTokens);
  assert.equal(actual.overview.requests, before.overview.requests);
  assert.equal(actual.overview.monthCostHKD / 8, before.overview.monthCostHKD / 7.8);
  assert.equal(actual.apps.find(app => app.id === 'marketing').budgetHKD, 12345);
  assert.equal(actual.apps.find(app => app.id === 'marketing').inputRate, 10);
  assert.equal(actual.recommendations.length, 0);
  assert.equal(actual.pricing.fxSource, 'Fabric SQL business configuration');
  assert.throws(() => buildDashboard(rows, { days: 30 }, { now, mode: 'demo', configuration }), /authenticated live/);
});

test('unconfigured or foreign-tenant configuration cannot make SQL requests or silently use a template', async () => {
  let connections = 0;
  const sqlStore = { configured: true, connect() { connections++; throw Error('Must not connect'); } };
  const configured = createBusinessConfigurationStore({ enabled: true, tenantId: tenant, sqlStore });
  const disabled = createBusinessConfigurationStore({ enabled: false, tenantId: tenant, sqlStore });
  await assert.rejects(disabled.read(identity), error => error.status === 503);
  await assert.rejects(configured.read({ ...identity, tenantId: owner }), error => error.status === 403);
  await assert.rejects(configured.save(identity, { clientSecret: 'fixture' }, 0), error => error.status === 400);
  assert.equal(connections, 0);
});

test('configured health weights tolerate floating-point totals without hiding missing evidence in a small positive-weight dimension', () => {
  const now = new Date('2026-11-09T01:00:00Z');
  const rows = generateDemo(now);
  const configuration = businessConfigurationTemplate();
  configuration.health.weights.cost -= 5e-10;
  const complete = buildDashboard(rows, { days: 30 }, { now, mode: 'live', configuration });
  assert(complete.apps.every(app => Number.isFinite(app.health.score)));
  configuration.health.weights = { cost: 0.3, reliability: 1e-10, model: 0.25, governance: 0.45 - 1e-10 };
  const missing = rows.map(row => ({ ...row, errors: null, throttles: null, meanDailyP95Ms: null }));
  const actual = buildDashboard(missing, { days: 30 }, { now, mode: 'live', configuration });
  assert(actual.apps.every(app => app.health.score === null && app.health.status === 'unknown'));
});

async function setup(t, { enabled = true, readFailure = false } = {}) {
  const control = createControlStore({ filename: ':memory:', bootstrap: { username: 'admin', passwordHash } });
  let record = null, reads = 0, writes = 0, nonce, challenge;
  const store = {
    configured: enabled, status: enabled ? 'not_checked' : 'not_configured',
    async read(id) {
      assert.equal(id.tenantId, tenant);
      reads++;
      if (!enabled || readFailure) throw configurationError('Actual Fabric is unavailable; no fallback.', 503);
      return record ? structuredClone(record) : null;
    },
    async save(id, document, revision) {
      assert.equal(id.objectId, owner);
      if (!enabled) throw configurationError('Fabric is not configured.', 503);
      if (revision !== (record?.revision || 0)) throw configurationError('Reload the changed Fabric revision.', 409);
      validateBusinessConfiguration(document); writes++;
      record = { revision: revision + 1, document, updatedBy: owner,
        updatedAt: new Date().toISOString(), source: 'Fabric SQL Database', runtimeRead: true };
      return structuredClone(record);
    },
    async history() { return record ? [{ revision: record.revision, actorId: owner, occurredAt: record.updatedAt }] : []; }
  };
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const app = createApp({
    env: { PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'admin', PORTAL_LOGIN_PASSWORD_HASH: passwordHash,
      AZURE_PORTAL_ORIGIN: origin, AZURE_PORTAL_CLIENT_ID: client,
      AZURE_PORTAL_PRIVATE_KEY_PATH: 'fixture', AZURE_PORTAL_CERTIFICATE_PATH: 'fixture',
      FABRIC_BUSINESS_CONFIG_ENABLED: 'true',
      ENTRA_TENANT_ID: tenant, ENTRA_CLIENT_ID: client, ENTRA_API_AUDIENCE: client, ENTRA_API_SCOPE: 'usage.read' },
    controlStore: control, businessConfigurationStore: store, logger: { error() {}, warn() {} },
    verifyToken: async () => ({ tid: tenant, oid: owner, scp: 'usage.read' }),
    readFabric: async () => ({ rows: [], updatedAt: null }),
    azureAuthOptions: {
      signAssertion: async () => 'synthetic-assertion',
      verifyIdToken: async () => ({ tid: tenant, oid: owner, nonce, aud: client,
        iss: `https://login.microsoftonline.com/${tenant}/v2.0`, exp: Date.now() / 1000 + 3600 }),
      fetcher: async (_url, options) => {
        assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), challenge);
        return new Response(JSON.stringify({ access_token: 'synthetic-arm-session', expires_in: 3600,
          scope: 'user_impersonation', id_token: 'synthetic-identity' }));
      }
    }
  });
  server.on('request', app);
  t.after(async () => { await new Promise(resolve => server.close(resolve)); app.locals.stopControlPlane(); });
  const headers = { Origin: origin, 'X-Portal-Request': '1', 'Content-Type': 'application/json' };
  const login = await fetch(`${origin}/api/portal/login`, {
    method: 'POST', headers, body: JSON.stringify({ username: 'admin', password })
  });
  assert.equal(login.status, 200);
  const portal = cookie(login);
  const start = await fetch(`${origin}/api/azure/login?tenant=${tenant}`, { headers: { Cookie: portal }, redirect: 'manual' });
  const target = new URL(start.headers.get('location'));
  nonce = target.searchParams.get('nonce'); challenge = target.searchParams.get('code_challenge');
  const callback = await fetch(`${origin}/api/azure/callback?code=fixture&state=${target.searchParams.get('state')}`, {
    headers: { Cookie: `${portal}; ${cookie(start)}` }, redirect: 'manual'
  });
  const allCookies = `${portal}; ${cookie(callback)}`;
  return { origin, headers: { ...headers, Cookie: allCookies }, control,
    get reads() { return reads; }, get writes() { return writes; }, portal,
    async userHeaders(username) {
      const response = await fetch(`${origin}/api/portal/login`, {
        method: 'POST', headers, body: JSON.stringify({ username, password })
      });
      assert.equal(response.status, 200);
      return { ...headers, Cookie: `${cookie(response)}; ${cookie(callback)}` };
    }
  };
}

test('configuration API requires real tenant session, exact fields and revision, with no silent local persistence', async t => {
  const f = await setup(t);
  assert.equal((await fetch(`${f.origin}/api/configuration`)).status, 401);
  assert.equal((await fetch(`${f.origin}/api/configuration`, { headers: { Cookie: f.portal } })).status, 401);
  const template = await (await fetch(`${f.origin}/api/configuration/template`, { headers: f.headers })).json();
  assert.equal(template.persisted, false);
  const absent = await fetch(`${f.origin}/api/configuration`, { headers: f.headers });
  assert.equal(absent.status, 404);
  assert.equal((await absent.json()).code, 'configuration-not-created');
  const save = body => fetch(`${f.origin}/api/configuration`, { method: 'PUT', headers: f.headers, body: JSON.stringify(body) });
  assert.equal((await save({ document: template.document, expectedRevision: 0, tenantId: owner })).status, 400);
  const created = await save({ document: template.document, expectedRevision: 0 });
  assert.equal(created.status, 201);
  const record = await created.json();
  assert.equal(record.revision, 1);
  const fresh = await (await fetch(`${f.origin}/api/configuration`, { headers: f.headers })).json();
  assert.equal(fresh.revision, 1);
  assert.equal(fresh.source, 'Fabric SQL Database');
  assert.equal((await save({ document: template.document, expectedRevision: 0 })).status, 409);
  assert.equal(f.writes, 1);
  const request = await fetch(`${f.origin}/api/configuration?tenant=${owner}`, { headers: f.headers });
  assert.equal(request.status, 400);
  const crossOrigin = await fetch(`${f.origin}/api/configuration`, { method: 'PUT',
    headers: { ...f.headers, Origin: 'https://other.invalid' },
    body: JSON.stringify({ document: template.document, expectedRevision: 1 }) });
  assert.equal(crossOrigin.status, 403);
  assert.equal(f.writes, 1);
});

test('configuration permissions separate existing consumption readers, configuration readers and editors on actual routes', async t => {
  const f = await setup(t);
  const root = f.control.userByName('admin');
  for (const [username, permissions] of [
    ['consumption-reader', ['consumption.view']],
    ['configuration-reader', ['consumption.view', 'configuration.view']],
    ['configuration-editor', ['consumption.view', 'configuration.view', 'configuration.edit']]
  ]) {
    const role = f.control.createRole(root, { name: username, permissions });
    const user = f.control.createUser(root, { username, roleIds: [role.id] }, passwordHash);
    f.control.changePassword(user.id, passwordHash);
  }
  const consumption = await f.userHeaders('consumption-reader');
  assert.equal((await fetch(`${f.origin}/configuration/`, { headers: consumption })).status, 403);
  assert.equal((await fetch(`${f.origin}/api/configuration/template`, { headers: consumption })).status, 403);
  const reader = await f.userHeaders('configuration-reader');
  assert.equal((await fetch(`${f.origin}/configuration/`, { headers: reader })).status, 200);
  const template = await (await fetch(`${f.origin}/api/configuration/template`, { headers: reader })).json();
  const body = JSON.stringify({ document: template.document, expectedRevision: 0 });
  assert.equal((await fetch(`${f.origin}/api/configuration`, { method: 'PUT', headers: reader, body })).status, 403);
  assert.equal(f.writes, 0);
  const editor = await f.userHeaders('configuration-editor');
  assert.equal((await fetch(`${f.origin}/api/configuration`, { method: 'PUT', headers: editor, body })).status, 201);
  assert.equal((await fetch(`${f.origin}/api/configuration`, { headers: reader })).status, 200);
  assert.equal(f.writes, 1);
});

test('enabled live analytics fail without a saved/readable Fabric configuration while Demo remains separate', async t => {
  for (const readFailure of [false, true]) {
    const f = await setup(t, { readFailure });
    const response = await fetch(`${f.origin}/api/live/dashboard`, {
      headers: { ...f.headers, Authorization: 'Bearer fixture-usage-token' }
    });
    assert.equal(response.status, 503);
    assert.equal(f.reads, 1);
    assert.equal((await fetch(`${f.origin}/api/demo/dashboard`, { headers: f.headers })).status, 200);
  }
});
