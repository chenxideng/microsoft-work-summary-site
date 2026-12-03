import mssql from 'mssql';
import { createAlertCredential } from './alert-identity.js';
import { alertError, alertWindow, transitionAlert } from './alerts.js';
import { GUID } from './cli-input.js';

export function alertStoreConfigured(env) {
  return Boolean(env.ALERT_SQL_SERVER && env.ALERT_SQL_DATABASE && env.ALERT_TENANT_ID);
}

export function createAlertStore(env = process.env, { credential = createAlertCredential(env, 'sql'), driver = mssql } = {}) {
  const sql = driver;
  const configured = alertStoreConfigured(env);
  let status = configured ? 'not_checked' : 'not_configured';
  const connect = async fn => {
    if (!configured) throw alertError('Fabric writable SQL database is not configured.', 503);
    let pool;
    try {
      const token = await credential.getToken('https://database.windows.net/.default', { abortSignal: AbortSignal.timeout(20000) });
      pool = new sql.ConnectionPool({
        server: env.ALERT_SQL_SERVER, database: env.ALERT_SQL_DATABASE, port: 1433,
        authentication: { type: 'azure-active-directory-access-token', options: { token: token.token } },
        options: { encrypt: true, trustServerCertificate: false }, connectionTimeout: 15000,
        requestTimeout: 20000, pool: { max: 2 }
      });
      await pool.connect(); status = 'connected'; return await fn(pool);
    }
    catch (error) { if (!error.status || error.status >= 500) status = 'unavailable'; throw error; }
    finally { if (pool) await pool.close(); }
  };
  const identityScope = identity => {
    if (!configured) throw alertError('Fabric writable SQL database is not configured.', 503);
    if (!identity || !GUID.test(identity.tenantId || '') || !GUID.test(identity.objectId || '')
      || identity.tenantId.toLowerCase() !== env.ALERT_TENANT_ID.toLowerCase()) {
      throw alertError('This Fabric store is not enabled for your tenant.', 403);
    }
  };
  const scope = (request, identity) => {
    identityScope(identity);
    return request.input('tenant', sql.UniqueIdentifier, identity.tenantId).input('owner', sql.UniqueIdentifier, identity.objectId);
  };
  const transaction = fn => connect(async pool => {
    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try { const result = await fn(tx); await tx.commit(); return result; }
    catch (error) { await tx.rollback(); throw error; }
  });
  const audit = (tx, rule, type, evidence) => new sql.Request(tx)
    .input('id', sql.UniqueIdentifier, rule.id).input('tenant', sql.UniqueIdentifier, rule.tenantId)
    .input('owner', sql.UniqueIdentifier, rule.ownerId).input('type', sql.NVarChar(24), type)
    .input('evidence', sql.NVarChar(sql.MAX), JSON.stringify(evidence))
    .query('INSERT INTO dbo.alert_events(rule_id,tenant_id,owner_id,event_type,evidence) VALUES(@id,@tenant,@owner,@type,@evidence)');
  return {
    configured, get status() { return status; }, tenantId: env.ALERT_TENANT_ID || null, connect,
    async list(identity) {
      identityScope(identity);
      return connect(async pool => {
        const rules = await scope(pool.request(), identity).query('SELECT policy,state FROM dbo.alert_rules WHERE tenant_id=@tenant AND owner_id=@owner ORDER BY updated_at DESC');
        const events = await scope(pool.request(), identity).query('SELECT TOP (100) id,rule_id,event_type,evidence,occurred_at FROM dbo.alert_events WHERE tenant_id=@tenant AND owner_id=@owner ORDER BY occurred_at DESC,id');
        return { rules: rules.recordset.map(row => ({ ...JSON.parse(row.policy), state: row.state ? JSON.parse(row.state) : null })),
          events: events.recordset.map(row => ({ id: row.id, ruleId: row.rule_id, type: row.event_type,
            evidence: JSON.parse(row.evidence), occurredAt: row.occurred_at.toISOString() })) };
      });
    },
    async save(identity, rule, expectedVersion = null) {
      identityScope(identity);
      if (!rule || !GUID.test(rule.id || '') || !GUID.test(rule.tenantId || '') || !GUID.test(rule.ownerId || '')
        || rule.tenantId.toLowerCase() !== identity.tenantId.toLowerCase()
        || rule.ownerId.toLowerCase() !== identity.objectId.toLowerCase()) {
        throw alertError('Policy identity must match the authenticated tenant and owner.', 403);
      }
      if (!Number.isInteger(rule.version) || rule.version < 1 || rule.version > 2147483647
        || (expectedVersion === null ? rule.version !== 1
          : !Number.isInteger(expectedVersion) || expectedVersion < 1 || expectedVersion >= 2147483647
            || rule.version !== expectedVersion + 1)) {
        throw alertError('Supply the current policy version; a saved edit must advance exactly one revision.');
      }
      const policy = JSON.stringify(rule);
      return transaction(async tx => {
        const request = scope(new sql.Request(tx), identity).input('id', sql.UniqueIdentifier, rule.id)
          .input('policy', sql.NVarChar(sql.MAX), policy).input('enabled', sql.Bit, rule.enabled)
          .input('version', sql.Int, rule.version).input('expected', sql.Int, expectedVersion);
        if (expectedVersion === null) {
          await request.query(`IF (SELECT COUNT(*) FROM dbo.alert_rules WITH (UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenant AND owner_id=@owner)>=50
            THROW 50001,'Rule limit reached',1;
            INSERT INTO dbo.alert_rules(id,tenant_id,owner_id,enabled,version,policy) VALUES(@id,@tenant,@owner,@enabled,@version,@policy)`);
        } else {
          const result = await request.query(`UPDATE dbo.alert_rules SET enabled=@enabled,version=@version,policy=@policy,state=NULL,updated_at=SYSUTCDATETIME()
            WHERE id=@id AND tenant_id=@tenant AND owner_id=@owner AND version=@expected`);
          if (result.rowsAffected[0] !== 1) throw alertError('The policy changed or is no longer available. Refresh before editing.', 409);
        }
        await audit(tx, rule, expectedVersion === null ? 'created' : 'updated', { name: rule.name, version: rule.version, enabled: rule.enabled });
        const readback = await scope(new sql.Request(tx), identity).input('id', sql.UniqueIdentifier, rule.id)
          .query('SELECT policy,version,enabled FROM dbo.alert_rules WHERE id=@id AND tenant_id=@tenant AND owner_id=@owner');
        let saved;
        try { saved = readback.recordset?.length === 1 ? JSON.parse(readback.recordset[0].policy) : null; }
        catch { throw alertError('Fabric policy readback is invalid. The policy and audit transaction was not committed.', 503); }
        if (!saved || JSON.stringify(saved) !== policy || readback.recordset[0].version !== rule.version
          || readback.recordset[0].enabled !== rule.enabled) {
          throw alertError('Fabric policy readback does not match the requested revision. The policy and audit transaction was not committed.', 503);
        }
        return saved;
      });
    },
    async remove(identity, id, version) {
      identityScope(identity);
      if (!GUID.test(id || '') || !Number.isInteger(version) || version < 1 || version > 2147483647) {
        throw alertError('Supply the policy ID and its current integer version.');
      }
      return transaction(async tx => {
        const request = scope(new sql.Request(tx), identity).input('id', sql.UniqueIdentifier, id).input('version', sql.Int, version);
        const result = await request.query('DELETE FROM dbo.alert_rules OUTPUT deleted.policy WHERE id=@id AND tenant_id=@tenant AND owner_id=@owner AND version=@version');
        if (!result.recordset.length) throw alertError('The policy changed or is no longer available.', 409);
        const rule = JSON.parse(result.recordset[0].policy);
        await new sql.Request(tx).input('id', sql.UniqueIdentifier, id).query('DELETE FROM dbo.alert_observations WHERE rule_id=@id');
        await audit(tx, rule, 'deleted', { name: rule.name, version });
      });
    },
    async enabledRules() {
      return connect(async pool => {
        await pool.request().input('tenant', sql.UniqueIdentifier, env.ALERT_TENANT_ID).query(`
          DELETE observations FROM dbo.alert_observations observations
          INNER JOIN dbo.alert_rules rules ON rules.id=observations.rule_id
          WHERE rules.tenant_id=@tenant AND observations.observed_at<DATEADD(day,-35,SYSUTCDATETIME());
          DELETE FROM dbo.alert_evaluations WHERE tenant_id=@tenant AND evaluated_at<DATEADD(day,-35,SYSUTCDATETIME());`);
        const result = await pool.request().input('tenant', sql.UniqueIdentifier, env.ALERT_TENANT_ID)
          .query('SELECT TOP (501) policy FROM dbo.alert_rules WHERE enabled=1 AND tenant_id=@tenant ORDER BY id');
        if (result.recordset.length > 500) throw alertError('Monitoring rule capacity exceeded.', 503);
        return result.recordset.map(row => JSON.parse(row.policy));
      });
    },
    async analyze(rule, observation, now) {
      const window = alertWindow(rule, now);
      if (!window.active || rule.metric === 'cost') return observation;
      return connect(async pool => {
        const result = await pool.request().input('samples', sql.NVarChar(sql.MAX), JSON.stringify(observation.samples))
          .input('from', sql.DateTime2, new Date(window.from)).input('to', sql.DateTime2, new Date(window.to))
          .query(`SELECT history.n,COUNT(points.value) AS coverage,SUM(points.value) AS total
            FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7)) AS history(n)
            LEFT JOIN OPENJSON(@samples) WITH(time datetime2 '$.time',value float '$.value') points
              ON points.time>=DATEADD(day,-history.n,@from) AND points.time<DATEADD(day,-history.n,@to)
            GROUP BY history.n ORDER BY history.n`);
        return { ...observation, summaries: result.recordset.map(row => ({
          from: window.from - row.n * 86400000, to: window.to - row.n * 86400000,
          coverage: row.coverage, total: row.total
        })), analysisSource: 'Fabric SQL Database SUM/COUNT' };
      });
    },
    async recordEvaluation(rule, evaluation, samples) {
      return transaction(async tx => {
        const result = await new sql.Request(tx).input('id', sql.UniqueIdentifier, rule.id).input('version', sql.Int, rule.version)
          .query('SELECT state FROM dbo.alert_rules WITH (UPDLOCK,HOLDLOCK) WHERE id=@id AND version=@version AND enabled=1');
        if (!result.recordset.length) return;
        const previous = result.recordset[0].state ? JSON.parse(result.recordset[0].state) : {};
        if (previous.evaluatedAt && Date.parse(previous.evaluatedAt) >= Date.parse(evaluation.evaluatedAt)) return;
        // A completed source window can count toward consecutive breaches only once.
        if (evaluation.sourceObservedAt && previous.evaluation?.sourceObservedAt === evaluation.sourceObservedAt
          && (rule.metric !== 'cost' || previous.evaluation?.value === evaluation.value)) return;
        const { state, event } = transitionAlert(rule, previous, evaluation);
        await new sql.Request(tx).input('id', sql.UniqueIdentifier, rule.id).input('state', sql.NVarChar(sql.MAX), JSON.stringify(state))
          .query('UPDATE dbo.alert_rules SET state=@state WHERE id=@id');
        await new sql.Request(tx).input('id', sql.UniqueIdentifier, rule.id).input('tenant', sql.UniqueIdentifier, rule.tenantId)
          .input('owner', sql.UniqueIdentifier, rule.ownerId).input('time', sql.DateTime2, new Date(evaluation.evaluatedAt))
          .input('evidence', sql.NVarChar(sql.MAX), JSON.stringify(evaluation))
          .query(`INSERT INTO dbo.alert_evaluations(rule_id,tenant_id,owner_id,evaluated_at,evidence) VALUES(@id,@tenant,@owner,@time,@evidence);
            DELETE FROM dbo.alert_evaluations WHERE rule_id=@id AND evaluated_at<DATEADD(day,-35,SYSUTCDATETIME());`);
        const valid = samples.filter(p => p.value !== null);
        if (valid.length) await new sql.Request(tx).input('id', sql.UniqueIdentifier, rule.id)
          .input('samples', sql.NVarChar(sql.MAX), JSON.stringify(valid))
          .query(`MERGE dbo.alert_observations WITH (HOLDLOCK) AS target
            USING (SELECT @id AS rule_id,CONVERT(datetime2,time,127) AS observed_at,value
              FROM OPENJSON(@samples) WITH(time nvarchar(40),value float)) AS source
            ON target.rule_id=source.rule_id AND target.observed_at=source.observed_at
            WHEN MATCHED THEN UPDATE SET value=source.value
            WHEN NOT MATCHED THEN INSERT(rule_id,observed_at,value) VALUES(source.rule_id,source.observed_at,source.value);
            DELETE FROM dbo.alert_observations WHERE rule_id=@id AND observed_at<DATEADD(day,-35,SYSUTCDATETIME());`);
        if (event) await audit(tx, rule, event.type, { ...event, name: rule.name, resource: rule.resource,
          metric: rule.metric, severity: rule.severity, currency: rule.currency, delivery: 'in_app' });
      });
    }
  };
}
