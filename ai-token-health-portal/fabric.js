import sql from 'mssql';
import { createFabricCredential } from './alert-identity.js';
import { validateRows } from './analytics.js';

export function fabricConfigured(env) {
  return Boolean(env.FABRIC_SQL_SERVER && env.FABRIC_SQL_DATABASE);
}

export const FABRIC_USAGE_COLUMNS = [
  'usage_date', 'application_id', 'application_name', 'subscription_name',
  'department', 'model_name', 'customer_name', 'environment', 'app_owner', 'input_tokens',
  'output_tokens', 'cached_input_tokens', 'requests', 'errors', 'throttles',
  'mean_daily_p95_ms', 'usage_cost_usd', 'baseline_tokens_per_request',
  'target_cost_per_request_usd', 'monthly_budget_hkd', 'smaller_model_eligible',
  'has_business_outcome', 'input_rate_usd_per_million', 'cached_rate_usd_per_million',
  'ingested_at'
];

export function createFabricReader(env = process.env) {
  const credential = createFabricCredential(env);
  return async identity => {
    if (!fabricConfigured(env)) {
      const error = new Error('Fabric SQL connection is not configured.');
      error.status = 503;
      throw error;
    }
    const token = await credential.getToken('https://database.windows.net/.default');
    const pool = new sql.ConnectionPool({
      server: env.FABRIC_SQL_SERVER, database: env.FABRIC_SQL_DATABASE, port: 1433,
      authentication: { type: 'azure-active-directory-access-token', options: { token: token.token } },
      options: { encrypt: true, trustServerCertificate: false },
      connectionTimeout: 15000, requestTimeout: 20000, pool: { max: 2 }
    });
    try {
      await pool.connect();
      const request = pool.request()
        .input('tenant', sql.NVarChar(64), identity.tid)
        .input('owner', sql.NVarChar(64), identity.oid)
        .input('admin', sql.Bit, identity.admin ? 1 : 0);
      const result = await request.query(`
        SELECT TOP (50001) ${FABRIC_USAGE_COLUMNS.join(', ')}
        FROM dbo.ai_usage_daily
        WHERE tenant_id = @tenant AND (@admin = 1 OR app_owner_object_id = @owner)
          AND usage_date >= DATEADD(day, -89, CONVERT(date, SYSUTCDATETIME()))
          AND usage_date <= CONVERT(date, SYSUTCDATETIME())
        ORDER BY usage_date, application_id`);
      if (result.recordset.length > 50000) throw new Error('Usage exceeds the safe query limit. Aggregate or partition the Fabric view.');
      const num = value => value == null ? null : Number(value);
      const rows = result.recordset.map(r => ({
        date: r.usage_date instanceof Date ? r.usage_date.toISOString().slice(0, 10) : String(r.usage_date).slice(0, 10),
        id: r.application_id, name: r.application_name, subscription: r.subscription_name,
        department: r.department, model: r.model_name, customer: r.customer_name,
        environment: r.environment, owner: r.app_owner,
        requests: num(r.requests), inputTokens: num(r.input_tokens), outputTokens: num(r.output_tokens),
        cachedTokens: num(r.cached_input_tokens), errors: num(r.errors), throttles: num(r.throttles),
        meanDailyP95Ms: num(r.mean_daily_p95_ms), costUSD: num(r.usage_cost_usd),
        baselineTokensPerRequest: num(r.baseline_tokens_per_request), targetCostPerRequestUSD: num(r.target_cost_per_request_usd),
        budgetHKD: num(r.monthly_budget_hkd), smallerModelEligible: r.smaller_model_eligible == null ? null : Boolean(r.smaller_model_eligible),
        hasBusinessOutcome: r.has_business_outcome == null ? null : Boolean(r.has_business_outcome),
        inputRate: num(r.input_rate_usd_per_million), cacheRate: num(r.cached_rate_usd_per_million)
      }));
      validateRows(rows);
      const timestamps = result.recordset.map(r => new Date(r.ingested_at).getTime()).filter(Number.isFinite);
      if (rows.length && timestamps.length !== rows.length) throw new Error('Fabric ingestion timestamps are incomplete.');
      return { rows, updatedAt: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null };
    } finally {
      await pool.close();
    }
  };
}
