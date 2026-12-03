import mssql from 'mssql';
import { GUID } from './cli-input.js';
import { configurationError, validateBusinessConfiguration } from './business-configuration.js';

export const BUSINESS_CONFIGURATION_PERMISSIONS = {
  'dbo.business_configuration': ['SELECT', 'INSERT', 'UPDATE'],
  'dbo.business_configuration_audit': ['SELECT', 'INSERT']
};
const conflict = () => configurationError('Business configuration changed. Reload the current Fabric revision before saving; nothing was overwritten.', 409);

function stored(row) {
  if (!row) return null;
  try {
    const document = validateBusinessConfiguration(JSON.parse(row.document));
    if (!Number.isInteger(row.revision) || row.revision < 1
      || !GUID.test(row.updated_by) || !(row.updated_at instanceof Date)
      || !Number.isFinite(row.updated_at.getTime())) throw new Error('Invalid stored metadata');
    return { revision: row.revision, document, updatedBy: row.updated_by,
      updatedAt: row.updated_at.toISOString(), source: 'Fabric SQL Database', runtimeRead: true };
  } catch {
    throw configurationError('The stored Fabric business configuration is invalid. No local or Demo defaults were substituted.', 503);
  }
}

export function createBusinessConfigurationStore({ enabled, sqlStore, tenantId, driver = mssql }) {
  const sql = driver;
  const configured = Boolean(enabled && sqlStore.configured && GUID.test(tenantId || ''));
  let state = configured ? 'not_checked' : 'not_configured';
  const scoped = identity => {
    if (!configured) throw configurationError('Direct Fabric business configuration is not configured. Complete the approved runtime connection and configuration-table grants first.', 503);
    if (!identity || !GUID.test(identity.tenantId || '') || !GUID.test(identity.objectId || '')
      || identity.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
      throw configurationError('Business configuration is not enabled for this authenticated tenant.', 403);
    }
  };
  const request = (connection, identity) => connection
    .input('tenant', sql.UniqueIdentifier, identity.tenantId);
  const query = 'SELECT revision,document,updated_by,updated_at FROM dbo.business_configuration WHERE tenant_id=@tenant';
  const connect = async fn => {
    try { const result = await sqlStore.connect(fn); state = 'connected'; return result; }
    catch (error) { if (!error.status || error.status >= 500) state = 'unavailable'; throw error; }
  };
  return {
    configured, get status() { return state; },
    async read(identity) {
      scoped(identity);
      return connect(async pool => {
        const result = await request(pool.request(), identity).query(query);
        if (!Array.isArray(result.recordset) || result.recordset.length > 1) {
          throw configurationError('Fabric returned an invalid business configuration result.', 503);
        }
        return stored(result.recordset[0]);
      });
    },
    async save(identity, document, expectedRevision) {
      scoped(identity);
      const validated = validateBusinessConfiguration(document);
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= 2147483647) {
        throw configurationError('Provide the current integer revision (0 only for the first explicit creation).');
      }
      const payload = JSON.stringify(validated);
      return connect(async pool => {
        const transaction = new sql.Transaction(pool);
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        try {
          const current = await request(new sql.Request(transaction), identity)
            .query('SELECT revision FROM dbo.business_configuration WITH (UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenant');
          if ((current.recordset[0]?.revision ?? 0) !== expectedRevision) throw conflict();
          const change = request(new sql.Request(transaction), identity)
            .input('revision', sql.Int, expectedRevision + 1)
            .input('expected', sql.Int, expectedRevision)
            .input('document', sql.NVarChar(sql.MAX), payload)
            .input('actor', sql.UniqueIdentifier, identity.objectId);
          if (expectedRevision === 0) {
            await change.query('INSERT dbo.business_configuration(tenant_id,revision,document,updated_by) VALUES(@tenant,@revision,@document,@actor)');
          } else {
            const result = await change.query(`UPDATE dbo.business_configuration
              SET revision=@revision,document=@document,updated_by=@actor,updated_at=SYSUTCDATETIME()
              WHERE tenant_id=@tenant AND revision=@expected`);
            if (result.rowsAffected[0] !== 1) throw conflict();
          }
          await request(new sql.Request(transaction), identity)
            .input('revision', sql.Int, expectedRevision + 1)
            .input('document', sql.NVarChar(sql.MAX), payload)
            .input('actor', sql.UniqueIdentifier, identity.objectId)
            .query('INSERT dbo.business_configuration_audit(tenant_id,revision,document,actor_id) VALUES(@tenant,@revision,@document,@actor)');
          const readback = await request(new sql.Request(transaction), identity).query(query);
          const saved = stored(readback.recordset[0]);
          if (!saved || saved.revision !== expectedRevision + 1 || JSON.stringify(saved.document) !== payload) {
            throw configurationError('Fabric configuration readback does not match the requested revision. The transaction was not committed.', 503);
          }
          await transaction.commit();
          return saved;
        } catch (error) {
          await transaction.rollback();
          throw error;
        }
      });
    },
    async history(identity) {
      scoped(identity);
      return connect(async pool => {
        const result = await request(pool.request(), identity).query(`SELECT TOP (50) revision,actor_id,occurred_at
          FROM dbo.business_configuration_audit WHERE tenant_id=@tenant ORDER BY revision DESC`);
        return result.recordset.map(row => ({ revision: row.revision, actorId: row.actor_id,
          occurredAt: row.occurred_at.toISOString() }));
      });
    }
  };
}
