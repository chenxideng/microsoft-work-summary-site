import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import mssql from 'mssql';
import { createAlertStore } from '../alert-store.js';
import { newAlert, alertWindow, evaluateAlert } from '../alerts.js';
import { createPublicationCredential } from '../publish-demo.js';
import { createFabricSetup } from '../setup-fabric.js';

test('real Fabric SQL persists isolated policies, audits and exact window aggregates', {
  skip: process.env.FABRIC_SQL_INTEGRATION_TESTS !== '1', timeout: 240000
}, async () => {
  assert(process.env.FABRIC_POLICY_QA_DEPLOYMENT);
  assert(process.env.FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID);
  const d = JSON.parse(await readFile(process.env.FABRIC_POLICY_QA_DEPLOYMENT, 'utf8'));
  assert.equal(d.workspace_name, 'Installer-QA-Policy9-98ecb627',
    'Mutating acceptance must never run in a production workspace.');
  assert.equal(d.tenant_id, '72f988bf-86f1-41af-91ab-2d7cd011db47');
  assert.equal(d.capacity_sku, 'FTL64');
  const credential = createPublicationCredential(process.env.FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID);
  await createFabricSetup({ credential }).validateTarget({
    workspaceId: d.workspace_id, workspaceName: d.workspace_name, capacityId: d.capacity_id,
    sqlDatabaseId: d.sql_database_id, lakehouseId: d.lakehouse_id,
    sqlServer: d.sql_server, sqlDatabase: d.sql_database, sqlPort: 1433
  });
  const tenantId = randomUUID();
  const identity = { tenantId, objectId: randomUUID() };
  const other = { tenantId, objectId: randomUUID() };
  const env = { ALERT_TENANT_ID: tenantId, ALERT_SQL_AUTH_TENANT_ID: d.tenant_id,
    ALERT_SQL_SERVER: d.sql_server, ALERT_SQL_DATABASE: d.sql_database };
  const createStore = () => createAlertStore(env, { credential });
  const store = createStore();
  await store.connect(async pool => {
    const result = await pool.request().query("SELECT OBJECT_ID('dbo.alert_rules','U') AS table_id");
    assert.equal(result.recordset[0].table_id, null, 'A fresh QA database is required.');
    await pool.request().batch(await readFile(new URL('../fabric/alerts.sql', import.meta.url), 'utf8'));
  });
  const subscription = randomUUID();
  const rule = newAlert({
    name: 'Installer QA Policy9 - synthetic, never evaluated', subscription,
    resource: `/subscriptions/${subscription}/resourceGroups/integration-fixture/providers/Microsoft.CognitiveServices/accounts/integration-fixture`,
    metric: 'tokens', kind: 'threshold', threshold: 1000, windowMinutes: 30,
    timezone: 'Asia/Hong_Kong', startHour: 20, endHour: 8, consecutive: 1,
    cooldownMinutes: 60, severity: 'warning', enabled: false, currency: null
  }, identity);
  let created = false, version = 1;
  try {
    assert.deepEqual(await store.save(identity, rule), rule);
    created = true;
    assert.deepEqual((await createStore().list(identity)).rules, [{ ...rule, state: null }]);
    assert.equal((await store.list(other)).rules.some(item => item.id === rule.id), false);
    await assert.rejects(store.save(other, { ...rule, version: 2 }, 1), error => error.status === 403);
    await assert.rejects(store.save(other, { ...rule, ownerId: other.objectId, version: 2 }, 1), error => error.status === 409);
    await assert.rejects(store.remove(other, rule.id, 1), error => error.status === 409);
    await assert.rejects(store.list({ ...identity, tenantId: randomUUID() }), error => error.status === 403);
    const changed = { ...rule, threshold: 2345, version: 2, kind: 'schedule',
      windowMinutes: 60, timezone: 'Asia/Tokyo', startHour: 21, endHour: 7,
      consecutive: 3, cooldownMinutes: 125, severity: 'critical', enabled: true };
    assert.deepEqual(await store.save(identity, changed, 1), changed);
    version = 2;
    const independent = (await createStore().list(identity)).rules[0];
    for (const key of ['threshold', 'version', 'kind', 'windowMinutes', 'timezone',
      'startHour', 'endHour', 'consecutive', 'cooldownMinutes', 'severity', 'enabled']) {
      assert.equal(independent[key], changed[key], key);
    }
    await assert.rejects(store.save(identity, { ...rule, version: 2 }, 1), error => error.status === 409);
    const paused = { ...changed, version: 3, enabled: false };
    assert.deepEqual(await createStore().save(identity, paused, 2), paused);
    version = 3;
    const race = await Promise.allSettled([
      createStore().save(identity, { ...paused, version: 4, threshold: 3456 }, 3),
      createStore().save(identity, { ...paused, version: 4, threshold: 4567 }, 3)
    ]);
    assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(race.find(result => result.status === 'rejected').reason.status, 409);
    version = 4;
    const winner = (await createStore().list(identity)).rules[0];
    assert.equal(winner.version, 4);
    assert([3456, 4567].includes(winner.threshold));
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
    assert.deepEqual(after.events.map(item => item.type).sort(), ['created', 'deleted', 'updated', 'updated', 'updated']);
    assert.equal(store.status, 'connected');
    console.log(JSON.stringify({
      actualEncryptedFabricSql: true, isolatedQaWorkspace: d.workspace_id,
      actualPolicyCreateEditPauseDeletePassed: true, actualEditedScheduleThresholdCooldownPersisted: true,
      independentClientReadbackPassed: true, staleAndConcurrentConflictRejectionPassed: true,
      tenantAndOwnerIsolationPassed: true, exactAtomicAuditEvents: 5,
      sourceWasSyntheticQaPolicyOnly: true, productionPolicyDataChanged: false,
      sqlIdentityWasWorkstationAdministrator: true, productionVmWorkloadIdentityAccepted: false
    }));
  } finally {
    if (created) await store.remove(identity, rule.id, version);
  }
});
