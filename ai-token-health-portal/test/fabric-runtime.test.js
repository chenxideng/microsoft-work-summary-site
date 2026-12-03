import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { checkFabricRuntime, runtimeEnvironment, validateRuntimeContext, verifyRuntimePermissions } from '../fabric-runtime.js';
import { createAlertStore } from '../alert-store.js';
import { createApp } from '../server.js';
import { main } from '../compiled-entry.js';

const tenant = '10000000-0000-4000-8000-000000000001';
const input = {
  schemaVersion: 1, authenticationTenantId: tenant,
  applicationTenantId: '20000000-0000-4000-8000-000000000002',
  sqlServer: 'fixture.msit-database.fabric.microsoft.com',
  sqlDatabase: 'AIControlTower-fixture', authentication: 'managed-identity',
  clientId: null, certificatePath: null, enableUsage: false
};
const rows = () => Object.entries({
  'dbo.alert_rules': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'dbo.alert_events': ['SELECT', 'INSERT'],
  'dbo.alert_observations': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'dbo.alert_evaluations': ['SELECT', 'INSERT', 'DELETE']
}).flatMap(([object_name, permissions]) => permissions.map(permission_name => ({
  database_name: input.sqlDatabase, object_name, permission_name, object_id: 123, allowed: 1
})));

function fixture({ records = rows(), tokenFailure = false, usageFailure = false } = {}) {
  const calls = [], queries = [];
  let closed = 0;
  const pool = { request: () => ({ query: async query => {
    queries.push(query);
    if (query.includes('TOP (0)')) {
      if (usageFailure) throw new Error('synthetic-private-upstream-detail');
      return { recordset: [] };
    }
    return { recordset: records };
  } }) };
  return {
    calls, queries, pool, get closed() { return closed; },
    credential: { async getToken(scope, options) {
      calls.push({ scope, hasTimeout: Boolean(options.abortSignal) });
      if (tokenFailure) throw new Error('synthetic-private-token-error');
      return { token: 'synthetic-runtime-token' };
    } },
    driver: { ConnectionPool: class {
      constructor(config) { calls.push(config); }
      async connect() {}
      request() { return pool.request(); }
      async close() { closed++; }
    } }
  };
}

test('runtime accepts only explicit workload identities and refuses deployment tokens, arbitrary hosts or incomplete certificates', () => {
  const result = validateRuntimeContext({ ...input, sqlServer: `${input.sqlServer},1433` });
  assert.equal(result.sqlServer, input.sqlServer);
  for (const change of [
    { sqlAccessToken: 'do-not-accept-admin-tokens' }, { authentication: 'azure-cli' },
    { sqlServer: 'localhost' }, { sqlServer: `${input.sqlServer},1444` },
    { authenticationTenantId: '00000000-0000-0000-0000-000000000000' },
    { applicationTenantId: '../other' }, { sqlDatabase: 'db\nINJECT=1' },
    { certificatePath: '/private/fixture.pem' },
    { authentication: 'certificate', clientId: tenant, certificatePath: '/private/../fixture.pem' }
  ]) {
    assert.throws(() => validateRuntimeContext({ ...input, ...change }), error =>
      error.code === 'INVALID_RUNTIME_CONTEXT' && !error.message.includes('do-not-accept-admin-tokens'));
  }
});

test('runtime configuration keeps data tenant separate and does not enable usage or background monitoring implicitly', () => {
  const env = runtimeEnvironment(validateRuntimeContext(input));
  assert.equal(env.ALERT_SQL_AUTH_TENANT_ID, input.authenticationTenantId);
  assert.equal(env.ALERT_TENANT_ID, input.applicationTenantId);
  assert.equal(env.FABRIC_RUNTIME_USAGE_ENABLED, 'false');
  assert.equal(env.ALERT_SQL_CLIENT_ID, '');
  assert.equal(env.ALERT_SQL_CERTIFICATE_PATH, '');
  assert(!Object.keys(env).some(key => key.startsWith('FABRIC_SQL_') || key.startsWith('ALERT_MONITOR')));
});

test('real workload preflight verifies all thirteen exact permissions, uses encrypted SQL, closes the pool and never writes or returns tokens', async () => {
  const f = fixture();
  const result = await checkFabricRuntime(input, f);
  assert.equal(result.database, 'connected');
  assert.equal(result.permissionsVerified, 13);
  assert.equal(result.usageView, 'not_requested');
  assert.equal(result.automaticCredentialFallback, false);
  assert.equal(result.writesPerformed, false);
  assert.equal(f.calls[0].scope, 'https://database.windows.net/.default');
  assert.equal(f.calls[0].hasTimeout, true);
  assert.equal(f.calls[1].options.encrypt, true);
  assert.equal(f.calls[1].options.trustServerCertificate, false);
  assert.equal(f.calls[1].server, input.sqlServer);
  assert.equal(f.closed, 1);
  assert.equal(f.queries.length, 1);
  assert(!JSON.stringify(result).includes('synthetic-runtime-token'));
  assert(!/\b(INSERT INTO|UPDATE dbo|DELETE FROM|CREATE USER|GRANT)\b/i.test(f.queries[0]));
});

test('missing permission, a duplicate permission row or another database cannot produce runtime readiness', async () => {
  for (const records of [
    rows().map((row, i) => i ? row : { ...row, allowed: 0 }),
    rows().map(row => ({ ...row, database_name: 'OtherDatabase' })),
    rows().map((row, i, all) => i ? row : all[1]),
    rows().map(row => ({ ...row, object_id: null }))
  ]) {
    const f = fixture({ records });
    await assert.rejects(checkFabricRuntime(input, f), error => error.code === 'RUNTIME_SQL_PERMISSIONS_MISSING');
    assert.equal(f.closed, 1);
  }
});

test('explicit usage enablement requires the actual complete view, including its owner and tenant predicates; no empty-view fallback', async () => {
  const f = fixture();
  const result = await checkFabricRuntime({ ...input, enableUsage: true }, f);
  assert.equal(result.usageView, 'ready');
  assert.equal(result.environment.FABRIC_SQL_AUTH_MODE, 'managed-identity');
  assert.equal(f.queries.length, 2);
  assert.match(f.queries[1], /TOP \(0\).*usage_date/s);
  assert.match(f.queries[1], /tenant_id IS NOT NULL AND app_owner_object_id IS NOT NULL/);
  await assert.rejects(checkFabricRuntime({ ...input, enableUsage: true }, fixture({ usageFailure: true })),
    error => error.code === 'RUNTIME_USAGE_VIEW_UNAVAILABLE' && !error.message.includes('synthetic-private'));
});

test('credential acquisition failure marks the alert store unavailable and returns only the actionable runtime error', async () => {
  const f = fixture({ tokenFailure: true });
  const store = createAlertStore(runtimeEnvironment(validateRuntimeContext(input)), f);
  await assert.rejects(store.connect(() => {}), /synthetic-private-token-error/);
  assert.equal(store.status, 'unavailable');
  assert.equal(f.closed, 0);
  await assert.rejects(checkFabricRuntime(input, f), error =>
    error.code === 'RUNTIME_SQL_CONNECTION_FAILED' && !error.message.includes('synthetic-private-token-error'));
});

test('startup checks the configured service store rather than reporting local SQLite or a configuration flag as SQL readiness', async t => {
  for (const failure of [false, true]) {
    const f = fixture();
    const errors = [];
    const env = { NODE_ENV: 'production', BASE_PATH: '/ai-finops',
      ...runtimeEnvironment(validateRuntimeContext(input)) };
    const store = createAlertStore(env, failure ? fixture({ tokenFailure: true }) : f);
    const app = createApp({ env, alertStore: store, startMonitoring: true,
      logger: { error: (...args) => errors.push(args), warn() {} } });
    await app.locals.fabricRuntimeReady;
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/ai-finops/healthz`);
    const health = await response.json();
    assert.equal(health.fabricRuntime.status, failure ? 'unavailable' : 'connected');
    assert.equal(health.alerts.database, failure ? 'unavailable' : 'connected');
    assert.equal(health.fabricConfigured, false);
    assert.equal(health.alerts.backgroundEnabled, false);
    assert.equal(errors.length, failure ? 1 : 0);
    assert(!JSON.stringify(health).includes('synthetic-private'));
  }
});

test('compiled runtime command rejects admin-token JSON before credentials or web startup', async () => {
  let stdout = '', stderr = '';
  const code = await main(['--fabric-runtime-check'], {
    stdin: Readable.from([JSON.stringify({ ...input, sqlAccessToken: 'never-copy-admin-token' })]),
    stdout: { write: value => { stdout += value; } },
    stderr: { write: value => { stderr += value; } }
  });
  assert.notEqual(code, 0);
  assert.equal(stdout, '');
  assert.equal(JSON.parse(stderr).error.code, 'INVALID_RUNTIME_CONTEXT');
  assert(!stderr.includes('never-copy-admin-token'));
});

test('explicit configuration mode requires all five additional SQL permissions without weakening the original runtime contract', async () => {
  const extra = Object.entries({
    'dbo.business_configuration': ['SELECT', 'INSERT', 'UPDATE'],
    'dbo.business_configuration_audit': ['SELECT', 'INSERT']
  }).flatMap(([object_name, values]) => values.map(permission_name => ({
    database_name: input.sqlDatabase, object_name, permission_name, object_id: 456, allowed: 1
  })));
  const context = { ...input, schemaVersion: 2, enableConfiguration: true };
  const f = fixture({ records: [...rows(), ...extra] });
  const result = await checkFabricRuntime(context, f);
  assert.equal(result.permissionsVerified, 18);
  assert.equal(result.businessConfiguration, 'ready');
  assert.equal(result.environment.FABRIC_BUSINESS_CONFIG_ENABLED, 'true');
  assert.equal(result.schemaVersion, 2);
  await assert.rejects(checkFabricRuntime(context, fixture()), error => error.code === 'RUNTIME_SQL_PERMISSIONS_MISSING');
  assert.throws(() => validateRuntimeContext({ ...input, enableConfiguration: true }), error => error.code === 'INVALID_RUNTIME_CONTEXT');
  assert.throws(() => validateRuntimeContext({ ...input, schemaVersion: 2 }), error => error.code === 'INVALID_RUNTIME_CONTEXT');
});
