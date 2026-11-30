import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { createApp } from '../server.js';
import { validateLoginIdentity } from '../azure-auth.js';
import { createAzureReader, monitoringPeriod, parseCosts, parseMetric, parseUsageDetails, validateResource } from '../azure-data.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const subscription = '22222222-2222-4222-8222-222222222222';
const clientId = '33333333-3333-4333-8333-333333333333';
const oid = '44444444-4444-4444-8444-444444444444';
const resourceId = `/subscriptions/${subscription}/resourceGroups/test/providers/Microsoft.CognitiveServices/accounts/foundry`;
const now = new Date('2026-11-09T03:00:00Z');
const quiet = { warn() {}, error() {} };
const env = {
  AZURE_PORTAL_CLIENT_ID: clientId, AZURE_PORTAL_ORIGIN: 'http://localhost',
  AZURE_PORTAL_PRIVATE_KEY_PATH: 'fixture-only', AZURE_PORTAL_CERTIFICATE_PATH: 'fixture-only'
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' } });
const cookieValue = response => response.headers.getSetCookie().filter(s => !s.includes('Max-Age=0')).map(s => s.split(';')[0]).join('; ');

async function withServer(options, fn) {
  const server = createApp({ env: {}, logger: quiet, ...options }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
}
const definition = (name, aggregation = 'Total', unit = 'Count') => ({ name: { value: name }, unit, supportedAggregationTypes: [aggregation] });
const metricBody = (name, value = 10, aggregation = 'total') => ({
  interval: 'P1D', value: [{ name: { value: name }, errorCode: 'Success', timeseries: [{
    data: [{ timeStamp: '2026-11-03T00:00:00Z', [aggregation]: value }, { timeStamp: '2026-11-04T00:00:00Z' }]
  }] }]
});
function azureFixture({ onlyCalls = false, costDenied = false, inventoryDenied = false } = {}) {
  const requests = [];
  return {
    requests,
    fetcher: async (target, init = {}) => {
      const url = new URL(target); requests.push({ url, init });
      assert.equal(init.headers.Authorization, 'Bearer user-authorized-fixture');
      if (url.pathname.endsWith('/deployments')) return inventoryDenied ? json({}, 403) : json({ value: [{ name: 'deployment', properties: { model: { name: 'gpt-fixture', version: '1' } }, sku: { name: 'Standard' } }] });
      if (url.pathname.endsWith('/metricDefinitions')) return json({ value: [
        definition('TotalCalls'), ...onlyCalls ? [] : [definition('ProcessedPromptTokens'), definition('GeneratedTokens')]
      ] });
      if (url.pathname.endsWith('/metrics')) return json(metricBody(url.searchParams.get('metricnames')));
      if (url.pathname.endsWith('/usageDetails')) return json({ value: [{
        id: 'public-fixture-meter-1', properties: { resourceId, date: '2026-11-03T00:00:00Z',
          quantity: 0.00443, cost: 0.042971, billingCurrency: 'HKD',
          meterDetails: { meterName: 'GPT fixture Input 1M Tokens', unitOfMeasure: 'provider-unit-code' } }
      }] });
      if (url.pathname.endsWith('/query')) {
        const query = JSON.parse(init.body);
        assert.equal(query.type, 'ActualCost');
        assert.equal(query.timePeriod.from, '2026-11-01T00:00:00.000Z');
        assert.deepEqual(query.dataset.filter.dimensions.values, [resourceId]);
        return costDenied ? json({}, 403) : json({ properties: {
          columns: [{ name: 'PreTaxCost' }, { name: 'UsageDate' }, { name: 'Currency' }],
          rows: [[12.34, 20261103, 'USD']]
        } });
      }
      if (url.pathname === resourceId) return json({ id: resourceId, kind: 'AIServices', name: 'foundry', location: 'eastus', tags: { owner: 'owner-fixture' } });
      throw new Error(`Unexpected Azure fixture endpoint ${url.pathname}`);
    }
  };
}

test('real metered usage uses exact resource IDs and only explicitly stated token units', () => {
  const item = (id, meterName, quantity = 0.00443, scope = resourceId) => ({
    id, properties: { resourceId: scope, date: '2026-11-03T00:00:00Z', quantity,
      cost: 0.042971, billingCurrency: 'HKD', meterDetails: { meterName, unitOfMeasure: '10000000' } }
  });
  const period = monitoringPeriod(30, now);
  const rows = parseUsageDetails([{ value: [item('a', 'Model Input 1M Tokens'),
    item('b', 'Search Transactions'), item('c', 'Model Cached Input 1K Tokens', 2),
    item('foreign', 'Model Input 1M Tokens', 9000, resourceId + '-other')] }], resourceId, period);
  assert.equal(rows.length, 3);
  assert.equal(rows.find(r => r.meter === 'Model Input 1M Tokens').tokenQuantity, 4430);
  assert.equal(rows.find(r => r.meter === 'Model Cached Input 1K Tokens').tokenQuantity, 2000);
  assert.equal(rows.find(r => r.meter === 'Search Transactions').tokenQuantity, null);
  const adjustment = parseUsageDetails([{ value: [item('refund', 'Model Input 1M Tokens', -0.5)] }], resourceId, period);
  assert.equal(adjustment[0].quantity, -0.5);
  assert.equal(adjustment[0].tokenQuantity, -500000);
  const invalidDate = item('invalid-date', 'Model Input 1M Tokens');
  invalidDate.properties.date = '2026-11-31T00:00:00Z';
  assert.throws(() => parseUsageDetails([{ value: [invalidDate] }], resourceId, period), /metered usage date/);
  assert.throws(() => parseUsageDetails([{ value: [item('a', 'Input 1M Tokens'), item('a', 'Input 1M Tokens')] }], resourceId, period), /duplicate/);
  assert.throws(() => parseUsageDetails([{ value: [item('a', 'Input 1M Tokens', NaN)] }], resourceId, period), /quantity/);
});

test('real routes require a session and cannot accept a browser-supplied role or tenant', async () => {
  await withServer({}, async base => {
    for (const route of ['tenants', 'subscriptions', `resources?subscription=${subscription}`, `dashboard?subscription=${subscription}&resource=${encodeURIComponent(resourceId)}`]) {
      assert.equal((await fetch(`${base}/api/azure/${route}`, { headers: { Authorization: 'Bearer fixture', Cookie: 'aict-session=made-up' } })).status, 401);
    }
    const session = await (await fetch(`${base}/api/azure/session`)).json();
    assert.deepEqual(session, { configured: false, personalTenantId: null, authenticated: false, identity: null, expiresAt: null });
    assert.equal((await fetch(`${base}/api/azure/login`)).status, 503);
  });
});
test('personal Azure entry uses a specific subscription tenant without allowing consumer-directory tokens', async () => {
  await withServer({ env: { ...env, AZURE_PORTAL_PERSONAL_TENANT_ID: tenant }, azureAuthOptions: {
    signAssertion: async () => 'fixture', verifyIdToken: async () => ({})
  } }, async base => {
    const session = await (await fetch(`${base}/api/azure/session`)).json();
    assert.equal(session.personalTenantId, tenant);
    const response = await fetch(`${base}/api/azure/login?tenant=${session.personalTenantId}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get('location')).pathname, `/${tenant}/oauth2/v2.0/authorize`);
    const denied = await fetch(`${base}/api/azure/login?tenant=9188040d-6c67-4c5b-b112-36a304b66dad`, { redirect: 'manual' });
    assert.equal(denied.status, 400);
    assert.match((await denied.json()).error, /personal Azure subscription/);
    assert.equal((await fetch(`${base}/api/azure/dashboard`)).status, 401);
  });
});
test('signed OAuth fixture enforces PKCE, nonce, session rotation, refresh serialization, logout origin and expiry', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  let clock = Date.now(), nonce, challenge, refreshes = 0, exchanges = 0;
  const captured = [];
  const authOptions = {
    clock: () => clock, signAssertion: async () => 'fixture-client-assertion',
    verifyIdToken: async token => (await jwtVerify(token, publicKey, { audience: clientId, algorithms: ['RS256'] })).payload,
    fetcher: async (url, init) => {
      exchanges++;
      const form = init.body;
      assert.equal(form.get('client_assertion'), 'fixture-client-assertion');
      if (form.get('grant_type') === 'refresh_token') { refreshes++; await new Promise(r => setTimeout(r, 10)); }
      else assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'), challenge);
      return json({
        access_token: 'user-authorized-fixture', refresh_token: 'private-refresh-fixture', expires_in: 3600,
        scope: 'user_impersonation',
        id_token: await new SignJWT({ tid: tenant, oid, nonce, name: 'Fixture user' }).setProtectedHeader({ alg: 'RS256' })
          .setAudience(clientId).setIssuer(`https://login.microsoftonline.com/${tenant}/v2.0`).setExpirationTime('1h').sign(privateKey)
      });
    }
  };
  await withServer({ env, azureAuthOptions: authOptions, azureReader: {
    subscriptions: async token => { captured.push(token); return []; }
  } }, async base => {
    const login = await fetch(`${base}/api/azure/login?tenant=${tenant}`, { redirect: 'manual' });
    const location = new URL(login.headers.get('location'));
    nonce = location.searchParams.get('nonce'); challenge = location.searchParams.get('code_challenge');
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(!location.searchParams.has('client_secret'));
    const loginCookie = cookieValue(login);
    const state = location.searchParams.get('state');
    const callback = await fetch(`${base}/api/azure/callback?code=fixture&state=${state}`, { headers: { Cookie: loginCookie }, redirect: 'manual' });
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get('location'), '/live/');
    const sessionCookie = cookieValue(callback);
    assert.match(callback.headers.getSetCookie().join(';'), /HttpOnly; SameSite=Lax/);
    assert.ok(!sessionCookie.includes('fixture'));
    const session = await (await fetch(`${base}/api/azure/session`, { headers: { Cookie: sessionCookie } })).json();
    assert.equal(session.identity.tenantId, tenant);
    assert.ok(!JSON.stringify(session).includes('user-authorized'));
    assert.ok(!JSON.stringify(session).includes('private-refresh'));
    const replay = await fetch(`${base}/api/azure/callback?code=fixture&state=${state}`, { headers: { Cookie: loginCookie }, redirect: 'manual' });
    assert.match(replay.headers.get('location'), /loginError/);
    assert.equal(exchanges, 1);
    clock += 3600001;
    await Promise.all([0, 1].map(() => fetch(`${base}/api/azure/subscriptions`, { headers: { Cookie: sessionCookie } })));
    assert.equal(refreshes, 1);
    assert.deepEqual(captured, ['user-authorized-fixture', 'user-authorized-fixture']);
    assert.equal((await fetch(`${base}/api/azure/resources?subscription=${subscription}&admin=true`, { headers: { Cookie: sessionCookie } })).status, 400);
    assert.equal((await fetch(`${base}/api/azure/logout`, { method: 'POST', headers: { Cookie: sessionCookie, Origin: 'https://evil.invalid' } })).status, 403);
    assert.equal((await fetch(`${base}/api/azure/logout`, { method: 'POST', headers: { Cookie: sessionCookie, Origin: env.AZURE_PORTAL_ORIGIN } })).status, 200);
    assert.equal((await fetch(`${base}/api/azure/subscriptions`, { headers: { Cookie: sessionCookie } })).status, 401);
  });
});
test('invalid OAuth state is rejected before any token exchange and Secure cookies are used on HTTPS', async () => {
  let exchanges = 0;
  await withServer({ env: { ...env, AZURE_PORTAL_ORIGIN: 'https://portal.invalid' }, azureAuthOptions: {
    signAssertion: async () => 'fixture', verifyIdToken: async () => ({}), fetcher: async () => { exchanges++; return json({}); }
  } }, async base => {
    const login = await fetch(`${base}/api/azure/login`, { redirect: 'manual' });
    assert.match(login.headers.getSetCookie().join(';'), /__Secure-aict-login=.*;.*Secure/);
    const response = await fetch(`${base}/api/azure/callback?code=fake&state=wrong`, { headers: { Cookie: cookieValue(login) }, redirect: 'manual' });
    assert.match(response.headers.get('location'), /loginError/);
    assert.equal(exchanges, 0);
    assert.equal((await fetch(`${base}/api/azure/login?tenant=https://evil.invalid`)).status, 400);
  });
});
test('login identity rejects wrong tenant, issuer, audience, nonce, consumer tenant and expiration', () => {
  const payload = { tid: tenant, oid, iss: `https://login.microsoftonline.com/${tenant}/v2.0`, aud: clientId, nonce: 'nonce', exp: now.getTime() / 1000 + 3600 };
  const options = { clientId, nonce: 'nonce', tenant, now: now.getTime() };
  assert.equal(validateLoginIdentity(payload, options).tenantId, tenant);
  for (const change of [
    { tid: subscription }, { oid: '' }, { nonce: 'other' }, { aud: 'other' }, { iss: 'https://evil.invalid' },
    { exp: now.getTime() / 1000 - 1 }, { tid: '9188040d-6c67-4c5b-b112-36a304b66dad' }
  ]) assert.throws(() => validateLoginIdentity({ ...payload, ...change }, options), /could not be validated/);
});
test('actual-provider fixture preserves gaps, provenance, native billing and missing health evidence', async () => {
  const fixture = azureFixture();
  const reader = createAzureReader({ ...fixture, clock: () => now, logger: quiet });
  const data = await reader.dashboard('user-authorized-fixture', subscription, resourceId, 7);
  assert.equal(data.mode, 'azure-live');
  assert.equal(data.overview.observedTokens, 20);
  assert.equal(data.overview.tokenCoverageDays, 1);
  assert.equal(data.tokenTrend.filter(d => d.value === null).length, 6);
  assert.equal(data.overview.healthScore, null);
  assert.equal(data.overview.estimatedSavings, null);
  assert.equal(data.overview.growthPercent, null);
  const cost = data.sources.find(s => s.id === 'cost');
  assert.equal(cost.amounts[0].currency, 'USD');
  assert.equal(cost.amounts[0].amount, 12.34);
  assert.equal(cost.latestObservation, '2026-11-03');
  assert.equal(data.sources.find(s => s.id === 'input').latestObservation, '2026-11-03T00:00:00.000Z');
  assert.equal(data.sources.find(s => s.id === 'input').queriedAt, now.toISOString());
  assert.ok(data.sources.every(s => s.scope === resourceId && s.provider && s.operation && s.period));
  assert.equal(data.attribution.application, null);
  assert.equal(data.attribution.rawPromptsStored, false);
});
test('generic calls never become tokens and independently denied cost/inventory remain explicit', async () => {
  const reader = createAzureReader({ ...azureFixture({ onlyCalls: true, costDenied: true, inventoryDenied: true }), clock: () => now, logger: quiet });
  const data = await reader.dashboard('user-authorized-fixture', subscription, resourceId, 7);
  assert.equal(data.overview.observedTokens, null);
  assert.equal(data.sources.find(s => s.id === 'calls').value, 10);
  assert.equal(data.sources.find(s => s.id === 'input').status, 'unsupported');
  assert.equal(data.sources.find(s => s.id === 'cost').status, 'forbidden');
  assert.equal(data.sources.find(s => s.id === 'cost').period.from, '2026-11-01T00:00:00.000Z');
  assert.equal(data.sources.find(s => s.id === 'inventory').status, 'forbidden');
  assert.ok(data.recommendations.some(r => r.category === 'Telemetry'));
});
test('resource validation prevents cross-subscription, path traversal and arbitrary-provider reads', async () => {
  let requests = 0;
  const reader = createAzureReader({ fetcher: async () => { requests++; return json({}); } });
  for (const invalid of [resourceId.replace(subscription, tenant), `${resourceId}/../../secrets`, 'https://evil.invalid', resourceId.replace('CognitiveServices', 'Storage')]) {
    assert.throws(() => validateResource(invalid, subscription), /within the selected/);
    await assert.rejects(reader.dashboard('fixture', subscription, invalid), /within the selected/);
  }
  assert.equal(requests, 0);
  assert.throws(() => monitoringPeriod(14, now), /7, 30 or 60/);
});
test('pagination accepts same-scope pages but never forwards a token to foreign URLs or another resource scope', async () => {
  let calls = 0;
  const reader = createAzureReader({ fetcher: async target => {
    calls++; const url = new URL(target);
    return json({ value: [{ subscriptionId: subscription, displayName: 'fixture' }],
      nextLink: url.searchParams.has('page') ? null : 'https://management.azure.com/subscriptions?api-version=2022-12-01&page=2' });
  } });
  assert.equal((await reader.subscriptions('fixture')).length, 2);
  assert.equal(calls, 2);
  for (const nextLink of ['https://evil.invalid/subscriptions', 'https://management.azure.com/tenants?api-version=1']) {
    let count = 0;
    const bad = createAzureReader({ fetcher: async () => { count++; return json({ value: [], nextLink }); } });
    await assert.rejects(bad.subscriptions('fixture'), /trusted|scope/);
    assert.equal(count, 1);
  }
});
test('metric and billing parsing reject invalid data; refunds and distinct currencies are preserved', () => {
  const period = monitoringPeriod(7, now), def = definition('TotalCalls');
  assert.equal(parseMetric(metricBody('TotalCalls'), def, 'Total', period).value, 10);
  assert.throws(() => parseMetric(metricBody('WrongMetric'), def, 'Total', period), /unexpected/);
  assert.throws(() => parseMetric(metricBody('TotalCalls', -1), def, 'Total', period), /invalid metric observation/);
  const body = metricBody('TotalCalls');
  body.value[0].timeseries[0].data[0].timeStamp = '2026-12-01T00:00:00Z';
  assert.throws(() => parseMetric(body, def, 'Total', period), /out-of-period/);
  const costs = parseCosts([{ properties: { columns: [{ name: 'Cost' }, { name: 'UsageDate' }, { name: 'Currency' }], rows: [[10, 20261103, 'USD'], [-2, 20261104, 'USD'], [100, 20261103, 'HKD']] } }]);
  assert.deepEqual(costs.map(c => [c.currency, c.amount]), [['USD', 8], ['HKD', 100]]);
  assert.throws(() => parseCosts([{ properties: { columns: [], rows: [] } }]), /did not return/);
  assert.throws(() => parseCosts([{ properties: { columns: [{ name: 'Cost' }, { name: 'UsageDate' }, { name: 'Currency' }], rows: [[1, 20260230, 'USD']] } }]), /invalid billing observation/);
});
test('upstream access denial is a failure, not an empty successful inventory', async () => {
  const reader = createAzureReader({ fetcher: async () => json({ error: { message: 'private upstream detail' } }, 403), logger: quiet });
  await assert.rejects(reader.resources('fixture', subscription), e => e.status === 403 && !e.message.includes('private upstream'));
});
