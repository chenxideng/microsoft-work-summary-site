import { AzureCliCredential } from '@azure/identity';
import sql from 'mssql';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAlertStore } from './alert-store.js';
import { GUID } from './cli-input.js';
import { contentHash, createDemoContent, demoFabric, upgradeDemoPlaybooks, validateDemoSnapshot } from './demo-content.js';

export function createPublicationCredential(accountId, Credential = AzureCliCredential) {
  if (accountId && !GUID.test(accountId)) throw new Error('FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID must identify an explicitly authorized Azure CLI account.');
  const cli = new Credential({ processTimeoutInMs: 20000,
    ...(accountId ? { subscription: accountId } : { tenantId: demoFabric.tenantId }) });
  return {
    async getToken(scope) {
      if (!['https://api.fabric.microsoft.com/.default', 'https://database.windows.net/.default'].includes(scope)) {
        throw new Error('The publication credential is limited to the configured Fabric and SQL resources.');
      }
      const token = await cli.getToken(scope);
      let tenant;
      try { tenant = JSON.parse(Buffer.from(token.token.split('.')[1], 'base64url').toString('utf8')).tid; }
      catch { throw new Error('The authorized CLI token tenant could not be verified; publication stopped.'); }
      if (typeof tenant !== 'string' || tenant.toLowerCase() !== demoFabric.tenantId) {
        throw new Error('The selected publication account belongs to a different tenant; no Fabric data was requested.');
      }
      return token;
    }
  };
}

export async function publishDemo(args = process.argv.slice(2)) {
  const seed = args[0] === '--seed';
  const upgrade = args[0] === '--upgrade-playbooks';
  if (args.length > 1 || (args[0] && !seed && !upgrade)) throw new Error('Use node publish-demo.js [--seed|--upgrade-playbooks].');
  const credential = createPublicationCredential(process.env.FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID);
  const token = await credential.getToken('https://api.fabric.microsoft.com/.default');
  const response = await fetch(`https://api.fabric.microsoft.com/v1/workspaces/${demoFabric.workspaceId}/sqlDatabases/${demoFabric.databaseId}`, {
    headers: { Authorization: `Bearer ${token.token}` }, redirect: 'error', signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Fabric SQL inventory failed: HTTP ${response.status}.`);
  const database = await response.json();
  if (database.id !== demoFabric.databaseId || database.displayName !== 'AIControlTower') throw new Error('Unexpected Fabric SQL item.');
  const store = createAlertStore({
    ALERT_TENANT_ID: demoFabric.tenantId,
    ALERT_SQL_SERVER: database.properties.serverFqdn.replace(/,1433$/, ''),
    ALERT_SQL_DATABASE: database.properties.databaseName
  }, { credential });
  const content = await store.connect(async pool => {
    if (seed) {
      await pool.request().batch(`
        IF OBJECT_ID(N'dbo.portal_demo_content', N'U') IS NULL
        CREATE TABLE dbo.portal_demo_content (
          id nvarchar(64) NOT NULL PRIMARY KEY,
          content nvarchar(max) NOT NULL CHECK (ISJSON(content)=1),
          updated_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME()
        );`);
      await pool.request().input('content', sql.NVarChar(sql.MAX), JSON.stringify(createDemoContent()))
        .query(`IF NOT EXISTS (SELECT 1 FROM dbo.portal_demo_content WHERE id=N'public-demo-v1')
          INSERT dbo.portal_demo_content(id,content) VALUES(N'public-demo-v1',@content);`);
    }
    let result = await pool.request().query("SELECT content FROM dbo.portal_demo_content WHERE id=N'public-demo-v1'");
    if (result.recordset.length !== 1) throw new Error('Fabric public demo document is missing. Seed it explicitly before publishing.');
    if (upgrade) {
      const original = result.recordset[0].content;
      const updated = upgradeDemoPlaybooks(JSON.parse(original));
      validateDemoSnapshot({ schemaVersion: 1, ...demoFabric, publishedAt: new Date().toISOString(),
        content: updated, contentHash: contentHash(updated) });
      const update = await pool.request().input('original', sql.NVarChar(sql.MAX), original)
        .input('updated', sql.NVarChar(sql.MAX), JSON.stringify(updated))
        .query(`UPDATE dbo.portal_demo_content SET content=@updated, updated_at=SYSUTCDATETIME()
          WHERE id=N'public-demo-v1' AND CONVERT(varbinary(max), content)=CONVERT(varbinary(max), @original);
          SELECT @@ROWCOUNT AS updated;`);
      if (update.recordset[0].updated !== 1) throw new Error('Demo content changed concurrently; no migration was applied. Read it again before retrying.');
      result = await pool.request().query("SELECT content FROM dbo.portal_demo_content WHERE id=N'public-demo-v1'");
      if (result.recordset.length !== 1 || contentHash(JSON.parse(result.recordset[0].content)) !== contentHash(updated)) {
        throw new Error('Fabric playbook readback changed; refusing to publish an unverified migration.');
      }
    }
    return JSON.parse(result.recordset[0].content);
  });
  const snapshot = validateDemoSnapshot({
    schemaVersion: 1, ...demoFabric, publishedAt: new Date().toISOString(),
    contentHash: contentHash(content), content
  });
  await writeFile(new URL('./demo-snapshot.json', import.meta.url), `${JSON.stringify(snapshot)}\n`, { mode: 0o644 });
  console.log(JSON.stringify({ workspaceId: snapshot.workspaceId, databaseId: snapshot.databaseId,
    publishedAt: snapshot.publishedAt, contentHash: snapshot.contentHash,
    syntheticRows: content.rows.length, demoPolicies: content.scenarios.length,
    source: 'Read back from actual Fabric SQL; public synthetic content only', runtimeIdentityProvisioned: false }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await publishDemo();
}
