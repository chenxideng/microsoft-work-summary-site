import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AzureCliCredential } from '@azure/identity';
import mssql from 'mssql';
import { createAlertStore } from '../alert-store.js';
import { newAlert, alertWindow, evaluateAlert } from '../alerts.js';

test('real Fabric SQL persists isolated policies, audits and exact window aggregates', {
  skip: process.env.FABRIC_SQL_INTEGRATION_TESTS !== '1', timeout: 180000
}, async () => {
  for (const key of ['ALERT_TENANT_ID', 'ALERT_SQL_SERVER', 'ALERT_SQL_DATABASE']) assert.ok(process.env[key], `${key} is required.`);
  const tenantId = process.env.ALERT_TENANT_ID;
  const identity = { tenantId, objectId: randomUUID() };
  const other = { tenantId, objectId: randomUUID() };
  const store = createAlertStore(process.env, {
    credential: new AzureCliCredential({ tenantId, processTimeoutInMs: 20000 })
  });
  const subscription = randomUUID();
  const rule = newAlert({
    name: '[integration-fixture] SQL verification', subscription,
    resource: `/subscriptions/${subscription}/resourceGroups/integration-fixture/providers/Microsoft.CognitiveServices/accounts/integration-fixture`,
    metric: 'tokens', kind: 'threshold', threshold: 1000, windowMinutes: 30,
    timezone: 'Asia/Hong_Kong', startHour: 20, endHour: 8, consecutive: 1,
    cooldownMinutes: 60, severity: 'warning', enabled: false, currency: null
  }, identity);
  let created = false, version = 1;
  try {
    await store.save(identity, rule);
    created = true;
    assert.equal((await store.list(identity)).rules.find(item => item.id === rule.id).enabled, false);
    assert.equal((await store.list(other)).rules.some(item => item.id === rule.id), false);
    await assert.rejects(store.save(other, { ...rule, version: 2 }, 1), error => error.status === 409);
    await assert.rejects(store.remove(other, rule.id, 1), error => error.status === 409);
    await assert.rejects(store.list({ ...identity, tenantId: randomUUID() }), error => error.status === 403);
    await store.save(identity, { ...rule, threshold: 1100, version: 2 }, 1);
    version = 2;
    await assert.rejects(store.save(identity, { ...rule, version: 2 }, 1), error => error.status === 409);
    const now = new Date(), window = alertWindow(rule, now);
    const samples = Array.from({ length: 6 }, (_, index) => ({
      time: new Date(window.from + index * 300000).toISOString(), value: 200
    }));
    const analyzed = await store.analyze(rule, { samples }, now);
    assert.equal(analyzed.summaries.length, 8);
    assert.equal(analyzed.summaries[0].coverage, 6);
    assert.equal(analyzed.summaries[0].total, 1200);
    assert.equal(evaluateAlert(rule, analyzed, now).status, 'breached');
    const missing = await store.analyze(rule, { samples: samples.slice(1) }, now);
    assert.equal(evaluateAlert(rule, missing, now).status, 'no_data');
    await store.recordEvaluation(rule, evaluateAlert(rule, analyzed, now), samples);
    const count = await store.connect(async pool => (await pool.request()
      .input('id', mssql.UniqueIdentifier, rule.id)
      .query('SELECT COUNT(*) AS count FROM dbo.alert_observations WHERE rule_id=@id')).recordset[0].count);
    assert.equal(count, 0, 'Disabled fixtures must not become monitored observations.');
    await store.remove(identity, rule.id, version);
    created = false;
    const after = await store.list(identity);
    assert.equal(after.rules.some(item => item.id === rule.id), false);
    assert.deepEqual(after.events.map(item => item.type).sort(), ['created', 'deleted', 'updated']);
    assert.equal(store.status, 'connected');
  } finally {
    if (created) await store.remove(identity, rule.id, version);
  }
});
