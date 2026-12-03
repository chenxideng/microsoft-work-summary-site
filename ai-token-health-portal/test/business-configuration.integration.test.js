import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import mssql from 'mssql';
import { createAlertStore } from '../alert-store.js';
import { createBusinessConfigurationStore } from '../business-configuration-store.js';
import { businessConfigurationTemplate } from '../business-configuration.js';
import { createPublicationCredential } from '../publish-demo.js';
import { createFabricSetup } from '../setup-fabric.js';
import { verifyRuntimePermissions } from '../fabric-runtime.js';

test('actual isolated Fabric SQL persists business revisions, audits, restart reads and conflict/tenant boundaries', {
  skip: process.env.FABRIC_BUSINESS_CONFIG_INTEGRATION_TESTS !== '1', timeout: 240000
}, async () => {
  assert(process.env.FABRIC_CONFIGURATION_QA_DEPLOYMENT);
  assert(process.env.FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID);
  const deployment = JSON.parse(await readFile(process.env.FABRIC_CONFIGURATION_QA_DEPLOYMENT, 'utf8'));
  assert.equal(deployment.workspace_name, 'Installer-QA-Configuration8-98ecb627',
    'Never run mutating configuration acceptance against a production workspace.');
  assert.equal(deployment.tenant_id, '72f988bf-86f1-41af-91ab-2d7cd011db47');
  assert.equal(deployment.capacity_sku, 'FTL64');
  const credential = createPublicationCredential(process.env.FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID);
  await createFabricSetup({ credential }).validateTarget({
    workspaceId: deployment.workspace_id, workspaceName: deployment.workspace_name,
    capacityId: deployment.capacity_id, sqlDatabaseId: deployment.sql_database_id,
    lakehouseId: deployment.lakehouse_id, sqlServer: deployment.sql_server,
    sqlDatabase: deployment.sql_database, sqlPort: 1433
  });
  const tenantId = randomUUID();
  const env = {
    ALERT_TENANT_ID: tenantId, ALERT_SQL_SERVER: deployment.sql_server,
    ALERT_SQL_DATABASE: deployment.sql_database, ALERT_SQL_AUTH_TENANT_ID: deployment.tenant_id
  };
  const createStore = () => {
    const sqlStore = createAlertStore(env, { credential });
    return { sqlStore, configuration: createBusinessConfigurationStore({ enabled: true, sqlStore, tenantId }) };
  };
  const original = createStore();
  await original.sqlStore.connect(async pool => {
    const current = await pool.request().query("SELECT OBJECT_ID('dbo.business_configuration','U') AS table_id");
    assert.equal(current.recordset[0].table_id, null, 'A fresh QA database is required; do not overwrite existing records.');
    await pool.request().batch(await readFile(new URL('../fabric/alerts.sql', import.meta.url), 'utf8'));
    await pool.request().batch(await readFile(new URL('../fabric/business-configuration.sql', import.meta.url), 'utf8'));
  });
  const identity = { tenantId, objectId: randomUUID() };
  assert.equal(await original.configuration.read(identity), null);
  const document = businessConfigurationTemplate();
  document.usdHkdRate = 8.01;
  document.applications = [{ id: 'Installer-QA-fixture', budgetHKD: 1234 }];
  const first = await original.configuration.save(identity, document, 0);
  assert.equal(first.revision, 1);
  assert.equal(first.document.usdHkdRate, 8.01);
  const restarted = createStore();
  const persisted = await restarted.configuration.read(identity);
  assert.deepEqual(persisted.document, first.document);
  assert.equal(persisted.revision, 1);
  const updated = structuredClone(document);
  updated.usdHkdRate = 8.02;
  const second = await restarted.configuration.save(identity, updated, 1);
  assert.equal(second.revision, 2);
  await assert.rejects(original.configuration.save(identity, document, 1), error => error.status === 409);
  const anotherOwner = { tenantId, objectId: randomUUID() };
  assert.equal((await original.configuration.read(anotherOwner)).revision, 2,
    'Business settings are shared within the explicitly authorized tenant, not copied per browser.');
  await assert.rejects(original.configuration.read({ ...identity, tenantId: randomUUID() }), error => error.status === 403);
  const race = await Promise.allSettled([
    original.configuration.save(identity, document, 2),
    restarted.configuration.save(anotherOwner, updated, 2)
  ]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = race.find(result => result.status === 'rejected');
  assert.equal(rejected.reason.status, 409);
  const third = await createStore().configuration.read(identity);
  assert.equal(third.revision, 3);
  const history = await original.configuration.history(identity);
  assert.deepEqual(history.map(entry => entry.revision), [3, 2, 1]);
  const permissions = await original.sqlStore.connect(pool => verifyRuntimePermissions(pool, {
    database: deployment.sql_database, enableConfiguration: true
  }));
  assert.equal(permissions.permissionsVerified, 18);
  assert.equal(permissions.businessConfiguration, 'ready');
  const counts = await original.sqlStore.connect(async pool => {
    const result = await pool.request().input('tenant', mssql.UniqueIdentifier, tenantId).query(`
SELECT (SELECT COUNT(*) FROM dbo.business_configuration WHERE tenant_id=@tenant) AS configuration_count,
       (SELECT COUNT(*) FROM dbo.business_configuration_audit WHERE tenant_id=@tenant) AS audit_count;`);
    return result.recordset[0];
  });
  assert.deepEqual(counts, { configuration_count: 1, audit_count: 3 });
  console.log(JSON.stringify({
    actualEncryptedFabricSql: true, isolatedQaWorkspace: deployment.workspace_id,
    actualConfigurationCreateReadUpdatePassed: true, independentClientReadbackPassed: true,
    staleAndConcurrentRevisionConflictsPassed: true, tenantIsolationPassed: true,
    atomicAuditRevisionsVerified: 3, adminCredentialOnly: true,
    approvedProductionVmIdentityAccepted: false, actualBusinessDataSeeded: false,
    dataFixturesContainedOnlyInDisposableQaDatabase: true
  }));
});
