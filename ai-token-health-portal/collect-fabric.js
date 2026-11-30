import { AzureCliCredential } from '@azure/identity';
import { randomUUID } from 'node:crypto';
import sql from 'mssql';
import { createAzureReader } from './azure-data.js';
import { createAlertStore } from './alert-store.js';
import { demoFabric } from './demo-content.js';

if (!process.env.FABRIC_ADMIN_AZURE_CONFIG_DIR) throw new Error('Provide the existing protected Fabric administrator CLI directory. Never deploy this cache.');
const tenantId = '9e361f59-ab75-49dd-be22-627c2bc01f40';
const subscription = '8c601f04-00be-472f-a6a4-a558d16101e8';
const sourceCredential = new AzureCliCredential({ tenantId, processTimeoutInMs: 20000 });
const { token } = await sourceCredential.getToken('https://management.azure.com/.default');
const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
if (claims.tid !== tenantId || !/^[0-9a-f-]{36}$/i.test(claims.oid || '')) throw new Error('Unexpected administrative source identity.');
const reader = createAzureReader();
const resources = await reader.resources(token, subscription);
const observations = [];
for (const resource of resources) observations.push(await reader.dashboard(token, subscription, resource.id, 30));

process.env.AZURE_CONFIG_DIR = process.env.FABRIC_ADMIN_AZURE_CONFIG_DIR;
process.env.AZURE_CORE_ENABLE_BROKER_ON_WINDOWS = 'false';
const credential = new AzureCliCredential({ tenantId: demoFabric.tenantId, processTimeoutInMs: 20000 });
const store = createAlertStore({
  ALERT_TENANT_ID: demoFabric.tenantId,
  ALERT_SQL_SERVER: 'x6eps4xrq2xudenlfv6naeo3i4-lihdw3h6l3guzbknxuadtz7ypm.msit-database.fabric.microsoft.com',
  ALERT_SQL_DATABASE: 'AIControlTower-5e2c478f-f1ea-410e-aee7-c5e93064846b'
}, { credential });
const collectionId = randomUUID();
await store.connect(async pool => {
  await pool.request().batch(`IF OBJECT_ID(N'dbo.portal_live_observations',N'U') IS NULL
    CREATE TABLE dbo.portal_live_observations (
      collection_id uniqueidentifier NOT NULL, tenant_id uniqueidentifier NOT NULL,
      owner_id uniqueidentifier NOT NULL, resource_id nvarchar(800) NOT NULL,
      collected_at datetime2 NOT NULL, payload nvarchar(max) NOT NULL CHECK(ISJSON(payload)=1)
    );`);
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    for (const observation of observations) {
      await new sql.Request(transaction).input('collection', sql.UniqueIdentifier, collectionId)
        .input('tenant', sql.UniqueIdentifier, tenantId).input('owner', sql.UniqueIdentifier, claims.oid)
        .input('resource', sql.NVarChar(800), observation.resource.id)
        .input('collected', sql.DateTime2, new Date(observation.queriedAt))
        .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(observation))
        .query(`INSERT dbo.portal_live_observations
          (collection_id,tenant_id,owner_id,resource_id,collected_at,payload)
          VALUES(@collection,@tenant,@owner,@resource,@collected,@payload)`);
    }
    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
  const result = await pool.request().input('collection', sql.UniqueIdentifier, collectionId)
    .query('SELECT COUNT(*) AS count FROM dbo.portal_live_observations WHERE collection_id=@collection');
  if (result.recordset[0]?.count !== observations.length) throw new Error('Fabric collection row count mismatch.');
});
console.log(JSON.stringify({ collectionId, workspaceId: demoFabric.workspaceId,
  realResourcesStored: observations.length,
  sources: observations.map(item => ({ resource: item.resource.name,
    monitorTokenDays: item.overview.tokenCoverageDays,
    billingStatus: item.sources.find(s => s.id === 'billingUsage').status,
    billingRecords: item.sources.find(s => s.id === 'billingUsage').rows?.length || 0 })),
  storage: 'Private Fabric SQL only; no local financial export or public demo copy',
  scheduled: false, runtimeIdentityProvisioned: false }));
