import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { alertWindow, evaluateAlert, newAlert, startAlertWorker, transitionAlert, validateAlert } from '../alerts.js';
import { createApp } from '../server.js';
import { createAzureReader } from '../azure-data.js';
import { createAlertMonitor } from '../alert-monitor.js';

const tenant = '11111111-1111-4111-8111-111111111111', owner = '22222222-2222-4222-8222-222222222222';
const subscription = '33333333-3333-4333-8333-333333333333';
const resource = `/subscriptions/${subscription}/resourceGroups/fixture/providers/Microsoft.CognitiveServices/accounts/fixture`;
const identity = { tenantId: tenant, objectId: owner };
const policy = { name: 'Token burst', subscription, resource, metric: 'tokens', kind: 'threshold',
  threshold: 1000, windowMinutes: 30, timezone: 'Asia/Hong_Kong', startHour: 20, endHour: 8,
  consecutive: 1, cooldownMinutes: 60, severity: 'warning', enabled: true, currency: null };
const now = new Date('2026-11-11T04:43:00Z');
const quiet = { error() {}, warn() {} };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const points = (from, to, value) => ({ samples: Array.from({ length: (to - from) / 300000 },
  (_, i) => ({ time: new Date(from + i * 300000).toISOString(), value })) });

test('policy validation rejects identity injection, wrong scope, unsupported currency and incoherent billing rules', () => {
  assert.deepEqual(validateAlert(policy), policy);
  const rule = newAlert(policy, identity, now);
  assert.equal(rule.tenantId, tenant); assert.equal(rule.ownerId, owner); assert.equal(rule.version, 1);
  for (const change of [{ ownerId: owner }, { threshold: NaN }, { threshold: 0 }, { windowMinutes: 1 },
    { timezone: 'invalid' }, { subscription: owner }, { enabled: 'true' }, { kind: 'schedule', startHour: 8, endHour: 8 },
    { metric: 'cost' }, { kind: 'budget' }, { currency: 'USD' },
    { metric: 'cost', currency: 'USD', windowMinutes: 1440, consecutive: 2 }]) {
    assert.throws(() => validateAlert({ ...policy, ...change }));
  }
});
test('windows exclude incomplete five-minute buckets, preserve threshold boundaries and never zero-fill gaps', () => {
  const window = alertWindow(policy, now);
  assert.equal(new Date(window.to).toISOString(), '2026-11-11T04:30:00.000Z');
  assert.equal(window.to - window.from, 1800000);
  const observation = points(window.from, window.to, 200);
  assert.equal(evaluateAlert(policy, observation, now).status, 'breached');
  assert.equal(evaluateAlert({ ...policy, threshold: 1200 }, observation, now).status, 'normal');
  observation.samples[2].value = null;
  assert.equal(evaluateAlert(policy, observation, now).status, 'no_data');
});
test('overnight local schedules accumulate the active interval and handle DST by actual elapsed time', () => {
  const rule = { ...policy, kind: 'schedule' };
  assert.equal(alertWindow(rule, now).active, false);
  const night = alertWindow(rule, new Date('2026-11-11T17:12:00Z'));
  assert.equal(new Date(night.from).toISOString(), '2026-11-11T12:00:00.000Z');
  const dst = alertWindow({ ...rule, timezone: 'America/New_York', startHour: 0, endHour: 4 }, new Date('2026-11-01T08:12:00Z'));
  assert.equal(new Date(dst.from).toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(dst.to - dst.from, 4 * 3600000);
});
test('spike baselines require seven complete historical windows and enforce the minimum volume floor', () => {
  const rule = { ...policy, kind: 'spike', threshold: 3 };
  const window = alertWindow(rule, now);
  const observation = points(window.from - 7 * 86400000, window.to, 10);
  for (const point of observation.samples) if (Date.parse(point.time) >= window.from) point.value = 200;
  const result = evaluateAlert(rule, observation, now);
  assert.equal(result.baseline, 60); assert.equal(result.value, 1200); assert.equal(result.status, 'breached');
  observation.samples[0].value = null;
  assert.equal(evaluateAlert(rule, observation, now).status, 'no_data');
});
test('billing remains currency-specific and UTC-period-specific, including credits and delayed data', () => {
  const rule = { ...policy, metric: 'cost', kind: 'budget', threshold: 100, windowMinutes: 1440, currency: 'HKD' };
  const observation = { latestObservation: '2026-11-10', amounts: [
    { currency: 'USD', daily: [{ date: '2026-11-10', amount: 10000 }] },
    { currency: 'HKD', daily: [{ date: '2026-11-09', amount: 160 }, { date: '2026-11-10', amount: -50 }] }
  ] };
  assert.equal(evaluateAlert(rule, observation, now).value, 110);
  assert.equal(evaluateAlert(rule, observation, now).status, 'breached');
  assert.equal(evaluateAlert({ ...rule, kind: 'threshold' }, observation, now).status, 'no_data');
  assert.equal(evaluateAlert({ ...rule, currency: 'EUR' }, observation, now).status, 'no_data');
});
test('state machine persists streaks, deduplicates reminders and preserves active incidents on missing telemetry', () => {
  const rule = { ...policy, consecutive: 2 };
  const evaluation = { status: 'breached', evaluatedAt: now.toISOString(), windowTo: now.toISOString(), value: 2000 };
  const first = transitionAlert(rule, {}, evaluation);
  assert.equal(first.event, null);
  const second = transitionAlert(rule, first.state, { ...evaluation, evaluatedAt: new Date(+now + 300000).toISOString(), windowTo: new Date(+now + 300000).toISOString() });
  assert.equal(second.event.type, 'firing');
  assert.equal(transitionAlert(rule, second.state, { ...evaluation, evaluatedAt: new Date(+now + 600000).toISOString(), windowTo: new Date(+now + 600000).toISOString() }).event, null);
  const gap = transitionAlert(rule, first.state, { ...evaluation, windowTo: new Date(+now + 3600000).toISOString() });
  assert.equal(gap.state.streak, 1);
  const missing = transitionAlert(rule, second.state, { ...evaluation, status: 'no_data' });
  assert.equal(missing.state.firing, true); assert.equal(missing.state.streak, 0);
  assert.equal(transitionAlert(rule, missing.state, { ...evaluation, status: 'normal' }).event.type, 'recovered');
});
test('five-minute Azure reader verifies source interval and requires both input and output observations', async () => {
  const window = alertWindow(policy, now), queries = [];
  const reader = createAzureReader({ clock: () => now, logger: quiet, fetcher: async target => {
    const url = new URL(target); queries.push(url);
    if (url.pathname.endsWith('/metricDefinitions')) return json({ value: ['ProcessedPromptTokens', 'GeneratedTokens'].map(name => ({
      name: { value: name }, supportedAggregationTypes: ['Total']
    })) });
    const name = url.searchParams.get('metricnames');
    return json({ interval: 'PT5M', value: [{ name: { value: name }, timeseries: [{ data: [
      { timeStamp: new Date(window.from).toISOString(), total: name === 'GeneratedTokens' ? 5 : 10 }
    ] }] }] });
  } });
  const observation = await reader.alertObservation('fixture', policy, { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString() });
  assert.equal(observation.samples[0].value, 15); assert.equal(observation.samples[1].value, null);
  assert.equal(queries.at(-1).searchParams.get('interval'), 'PT5M');
  assert.equal(queries.at(-1).searchParams.get('AutoAdjustTimegrain'), 'false');
});
test('monitoring identity is restricted to the configured tenant and reuses bounded source results', async () => {
  let reads = 0;
  const read = createAlertMonitor({ env: { ALERT_TENANT_ID: tenant }, clock: () => now,
    credential: { getToken: async scope => { assert.equal(scope, 'https://management.azure.com/.default'); return { token: 'fixture' }; } },
    azure: { alertObservation: async () => { reads++; return { samples: [] }; } } });
  const rule = newAlert(policy, identity, now);
  await read(rule); await read(rule); assert.equal(reads, 1);
  await assert.rejects(read({ ...rule, tenantId: owner }), /tenant mismatch/);
});

async function authenticatedServer(store, fn) {
  const client = '55555555-5555-4555-8555-555555555555';
  let nonce, challenge;
  const env = { AZURE_PORTAL_CLIENT_ID: client, AZURE_PORTAL_ORIGIN: 'http://localhost',
    AZURE_PORTAL_PRIVATE_KEY_PATH: 'fixture', AZURE_PORTAL_CERTIFICATE_PATH: 'fixture' };
  const server = createApp({ env, alertStore: store, logger: quiet,
    azureAuthOptions: { signAssertion: async () => 'fixture', verifyIdToken: async () => ({
      tid: tenant, oid: owner, nonce, aud: client, iss: `https://login.microsoftonline.com/${tenant}/v2.0`, exp: Math.floor(Date.now() / 1000) + 3600
    }), fetcher: async (_url, init) => {
      assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'), challenge);
      return json({ access_token: 'fixture', expires_in: 3600, scope: 'user_impersonation', id_token: 'fixture' });
    } },
    azureReader: { assertResourceAccess: async (_token, sub, id) => { assert.equal(sub, subscription); assert.equal(id, resource); } }
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/azure`;
  try {
    assert.equal((await fetch(`${base}/alerts`)).status, 401);
    const login = await fetch(`${base}/login`, { redirect: 'manual' });
    const redirect = new URL(login.headers.get('location'));
    nonce = redirect.searchParams.get('nonce'); challenge = redirect.searchParams.get('code_challenge');
    const loginCookie = login.headers.getSetCookie().map(s => s.split(';')[0]).join('; ');
    const callback = await fetch(`${base}/callback?code=fixture&state=${redirect.searchParams.get('state')}`, { headers: { Cookie: loginCookie }, redirect: 'manual' });
    const cookie = callback.headers.getSetCookie().filter(s => !s.includes('Max-Age=0')).map(s => s.split(';')[0]).join('; ');
    const headers = { Cookie: cookie, Origin: 'http://localhost', 'Content-Type': 'application/json', 'X-Alert-Request': '1' };
    await fn(base, headers);
  } finally { await new Promise(resolve => server.close(resolve)); }
}
test('alert APIs require trusted identity, same origin and configured storage; never substitute demo persistence', async () => {
  const saved = [];
  await authenticatedServer({ configured: true, tenantId: tenant, list: async id => { assert.deepEqual(id, { ...identity, name: 'Microsoft Entra account' }); return { rules: saved, events: [] }; },
    save: async (id, rule, expected = null) => {
      assert.equal(id.tenantId, tenant);
      if (expected !== null && saved[0]?.version !== expected) throw Object.assign(new Error('Fixture revision conflict'), { status: 409 });
      saved.splice(0, saved.length, rule);
      return rule;
    },
    remove: async (_id, ruleId, version) => {
      assert.equal(ruleId, saved[0].id); assert.equal(version, saved[0].version);
      saved.splice(0);
    }
  }, async (base, headers) => {
    assert.equal((await fetch(`${base}/alerts`, { headers })).status, 200);
    assert.equal((await fetch(`${base}/alerts`, { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' }, body: JSON.stringify(policy) })).status, 403);
    assert.equal((await fetch(`${base}/alerts`, { method: 'POST', headers, body: JSON.stringify({ ...policy, tenantId: owner }) })).status, 400);
    const created = await fetch(`${base}/alerts`, { method: 'POST', headers, body: JSON.stringify(policy) });
    assert.equal(created.status, 201); const rule = await created.json();
    assert.equal(rule.ownerId, owner); assert.equal(rule.tenantId, tenant);
    assert.equal((await fetch(`${base}/alerts/${rule.id}`, { method: 'PUT', headers, body: JSON.stringify({ ...policy, version: 0 }) })).status, 400);
    const edit = { ...policy, threshold: 2000, kind: 'schedule', startHour: 21, endHour: 7,
      timezone: 'Asia/Tokyo', cooldownMinutes: 120, enabled: false, version: 1 };
    const edited = await fetch(`${base}/alerts/${rule.id}`, { method: 'PUT', headers, body: JSON.stringify(edit) });
    assert.equal(edited.status, 200);
    const updated = await edited.json();
    assert.equal(updated.version, 2);
    for (const key of ['threshold', 'kind', 'startHour', 'endHour', 'timezone', 'cooldownMinutes', 'enabled']) {
      assert.equal(updated[key], edit[key], key);
    }
    const reload = await (await fetch(`${base}/alerts`, { headers })).json();
    assert.equal(reload.rules[0].threshold, 2000);
    assert.equal((await fetch(`${base}/alerts/${rule.id}`, {
      method: 'PUT', headers, body: JSON.stringify(edit)
    })).status, 409);
    const deleted = await fetch(`${base}/alerts/${rule.id}`, {
      method: 'DELETE', headers, body: JSON.stringify({ version: 2 })
    });
    assert.equal(deleted.status, 200);
    assert.equal(saved.length, 0);
  });
  await authenticatedServer({ configured: false }, async (base, headers) => {
    assert.equal((await (await fetch(`${base}/alerts`, { headers })).json()).configured, false);
    assert.equal((await fetch(`${base}/alerts`, { method: 'POST', headers, body: JSON.stringify(policy) })).status, 503);
  });
  await authenticatedServer({ configured: true, tenantId: owner }, async (base, headers) => {
    assert.equal((await fetch(`${base}/alerts`, { method: 'POST', headers, body: JSON.stringify(policy) })).status, 403);
  });
});
test('worker records source failures as insufficient data, without fabricated observations', async () => {
  const records = [];
  await new Promise((resolve, reject) => {
    const stop = startAlertWorker({ logger: quiet, intervalMs: 100000, clock: () => now,
      read: async () => { throw new Error('fixture upstream outage'); },
      store: { enabledRules: async () => [newAlert(policy, identity, now)], analyze: async (_rule, observation) => observation,
        recordEvaluation: async (_rule, result, samples) => {
          try { records.push(result); assert.equal(result.status, 'no_data'); assert.deepEqual(samples, []); stop(); resolve(); }
          catch (error) { stop(); reject(error); }
        } }
    });
  });
  assert.equal(records.length, 1);
});
