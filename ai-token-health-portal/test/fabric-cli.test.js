import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import net from 'node:net';
import { executeFabricCommand } from '../fabric-cli.js';
import { main } from '../compiled-entry.js';
import { createDeploymentCredential, FABRIC_SCOPE, SQL_SCOPE, readStdinJson, validateFabricContext } from '../cli-input.js';
import { normalizeFabricSqlServer } from '../setup-fabric.js';
import { APP_VERSION } from '../version.js';

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const notebookId = id(7), jobId = id(8);

function fixture({ sqlFailure = false, notebookFailure = false, status = 'Completed', metadata = {} } = {}) {
  const input = {
    schemaVersion: 1, authenticationTenantId: id(1), applicationTenantId: id(2),
    capacityId: id(3), workspaceId: id(4), workspaceName: 'Installer-QA-Fixture',
    sqlDatabaseId: id(5), lakehouseId: id(6),
    sqlServer: 'fixture-sql.msit-database.fabric.microsoft.com',
    sqlDatabase: `AIControlTower-${id(5)}`, sqlPort: 1433,
    fabricAccessToken: 'synthetic-fabric-token', fabricExpiresOnTimestamp: Date.now() + 3600000,
    sqlAccessToken: 'synthetic-sql-token', sqlExpiresOnTimestamp: Date.now() + 3600000
  };
  const calls = [], pools = [], batches = [];
  let closes = 0;
  const workspace = { id: input.workspaceId, displayName: input.workspaceName,
    capacityId: input.capacityId, oneLakeEndpoints: { dfsEndpoint: 'https://onelake.dfs.fabric.microsoft.com/' },
    ...metadata.workspace };
  const database = { id: input.sqlDatabaseId, workspaceId: input.workspaceId, displayName: 'AIControlTower',
    properties: { serverFqdn: `${input.sqlServer},1433`, databaseName: input.sqlDatabase },
    ...metadata.database };
  const lakehouse = { id: input.lakehouseId, workspaceId: input.workspaceId, displayName: 'ai_consumption_history',
    properties: { oneLakeTablesPath: `https://onelake.dfs.fabric.microsoft.com/${input.workspaceId}/${input.lakehouseId}/Tables` },
    ...metadata.lakehouse };
  const json = (body, statusCode = 200, headers = {}) => new Response(JSON.stringify(body), { status: statusCode, headers });
  const fetcher = async (url, options) => {
    const uri = new URL(url), route = uri.pathname, base = `/v1/workspaces/${input.workspaceId}`;
    assert.equal(uri.origin, 'https://api.fabric.microsoft.com');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `Bearer ${input.fabricAccessToken}`);
    calls.push({ route, method: options.method, body: options.body && JSON.parse(options.body) });
    if (route === '/v1/capacities') return json({ value: [{ id: input.capacityId, state: 'Active', sku: 'FTL64', ...metadata.capacity }] });
    if (route === base) return json(workspace);
    if (route === `${base}/sqlDatabases/${input.sqlDatabaseId}`) return json(database);
    if (route === `${base}/lakehouses/${input.lakehouseId}`) return json(lakehouse);
    if (route === `${base}/sqlDatabases`) return json({ value: [database] });
    if (route === `${base}/lakehouses`) return json({ value: [lakehouse] });
    if (route === `${base}/notebooks` && options.method === 'GET') return json({ value: [] });
    if (route === `${base}/notebooks` && options.method === 'POST') {
      return notebookFailure ? json({ errorCode: input.fabricAccessToken }, 403)
        : json({ id: notebookId, displayName: 'AI Consumption - Analyze and Archive' }, 201);
    }
    if (route === `${base}/notebooks/${notebookId}`) return json({ id: notebookId, displayName: 'AI Consumption - Analyze and Archive' });
    if (route === `${base}/items/${notebookId}/jobs/RunNotebook/instances`) {
      return new Response(null, { status: 202, headers: {
        location: `https://api.fabric.microsoft.com${base}/items/${notebookId}/jobs/instances/${jobId}`
      } });
    }
    if (route === `${base}/notebooks/${notebookId}/jobs/execute/instances/${jobId}`) {
      return json({ status, failureReason: { message: input.fabricAccessToken } });
    }
    throw new Error(`Unexpected fixture API request: ${route}`);
  };
  class ConnectionPool {
    constructor(config) { pools.push(config); }
    async connect() { if (sqlFailure) throw new Error(input.sqlAccessToken); }
    request() { return { batch: async schema => { batches.push(schema); } }; }
    async close() { closes++; }
  }
  return { input, fetcher, driver: { ConnectionPool }, pause: async () => {},
    calls, pools, batches, get closes() { return closes; } };
}

test('postprovision reuses the real schema and notebook helpers with an explicit nonlegacy workspace and no resource reassignment/seeds', async () => {
  const f = fixture();
  const result = await executeFabricCommand('--fabric-postprovision', f.input, f);
  assert.equal(result.initialized, true);
  assert.equal(result.database, 'connected');
  assert.equal(result.version, APP_VERSION);
  assert.equal(result.workspaceId, f.input.workspaceId);
  assert.equal(result.notebookId, notebookId);
  assert.equal(f.closes, 1);
  assert.equal(f.pools[0].server, f.input.sqlServer);
  assert.equal(f.pools[0].port, 1433);
  assert.equal(f.pools[0].authentication.options.token, f.input.sqlAccessToken);
  assert.equal(f.pools[0].options.encrypt, true);
  assert.equal(f.pools[0].options.trustServerCertificate, false);
  assert.equal(f.batches[0], await readFile(new URL('../fabric/alerts.sql', import.meta.url), 'utf8'));
  const creation = f.calls.find(call => call.method === 'POST');
  assert.equal(creation.route, `/v1/workspaces/${f.input.workspaceId}/notebooks`);
  const definition = JSON.parse(Buffer.from(creation.body.definition.parts[0].payload, 'base64').toString('utf8'));
  assert.equal(definition.cells[1].source.join(''), await readFile(new URL('../fabric/consumption-analysis.py', import.meta.url), 'utf8'));
  assert.match(definition.cells[0].source.join(''), new RegExp(f.input.sqlDatabaseId));
  assert.ok(!f.calls.some(call => /assignToCapacity|schedules|RunNotebook/.test(call.route)));
  assert.ok(!JSON.stringify(result).includes(f.input.fabricAccessToken));
  assert.ok(!JSON.stringify(result).includes(f.input.sqlAccessToken));
});

test('trusted SQL metadata normalizes only standard 1433 and supports observed MSIT endpoint without putting comma-port into mssql', () => {
  assert.equal(normalizeFabricSqlServer('sql.msit-database.fabric.microsoft.com,1433'), 'sql.msit-database.fabric.microsoft.com');
  assert.equal(normalizeFabricSqlServer('sql.database.fabric.microsoft.com'), 'sql.database.fabric.microsoft.com');
  for (const bad of ['sql.msit-database.fabric.microsoft.com,1444', 'sql.msit-database.fabric.microsoft.com,1433,1433',
    'tcp:sql.database.fabric.microsoft.com,1433', 'sql.example.com,1433', ' sql.database.fabric.microsoft.com,1433']) {
    assert.throws(() => normalizeFabricSqlServer(bad));
  }
});

test('foreign SQL host, names, capacity and item IDs are rejected before any SQL connection', async () => {
  for (const patch of [{ sqlServer: 'other.msit-database.fabric.microsoft.com' },
    { sqlDatabase: 'OtherDatabase' }, { workspaceName: 'OtherWorkspace' }, { capacityId: id(99) },
    { sqlDatabaseId: id(99) }, { lakehouseId: id(99) }]) {
    const f = fixture();
    await assert.rejects(executeFabricCommand('--fabric-postprovision', { ...f.input, ...patch }, f),
      error => error.code === 'TARGET_VERIFICATION_FAILED');
    assert.equal(f.pools.length, 0);
  }
  const f = fixture({ metadata: { database: { properties: { serverFqdn: 'attacker.example,1433', databaseName: 'db' } } } });
  await assert.rejects(executeFabricCommand('--fabric-postprovision', f.input, f), error => error.code === 'TARGET_VERIFICATION_FAILED');
  assert.equal(f.pools.length, 0);
});

test('new CLI refuses paid or inactive capacities without changing legacy helper defaults', async () => {
  for (const capacity of [{ sku: 'F4' }, { sku: 'F64' }, { state: 'Inactive' }]) {
    const f = fixture({ metadata: { capacity } });
    await assert.rejects(executeFabricCommand('--fabric-postprovision', f.input, f), error => error.code === 'TARGET_VERIFICATION_FAILED');
    assert.equal(f.pools.length, 0);
  }
});

test('version, port, exact field shape, identifiers, token grammar and finite future millisecond expiry are enforced', () => {
  const { input } = fixture();
  for (const patch of [{ schemaVersion: 2 }, { sqlPort: 1444 }, { sqlPort: '1433' },
    { workspaceId: '../foreign' }, { sqlServer: `${input.sqlServer},1433` },
    { extra: 'not-permitted' }, { fabricExpiresOnTimestamp: Date.now() - 1 },
    { sqlExpiresOnTimestamp: Infinity }, { sqlExpiresOnTimestamp: 'future' },
    { fabricAccessToken: 'header\r\ninjection' }, { applicationTenantId: null }]) {
    assert.throws(() => validateFabricContext('--fabric-postprovision', { ...input, ...patch }));
  }
  const missing = { ...input }; delete missing.authenticationTenantId;
  assert.throws(() => validateFabricContext('--fabric-postprovision', missing));
});

test('deployment credential is memory-only, exact-resource/exact-tenant limited, expires and is disposed', async () => {
  const { input } = fixture();
  let time = Date.now();
  const context = validateFabricContext('--fabric-postprovision', input, () => time);
  const credential = createDeploymentCredential(context, () => time);
  assert.equal((await credential.getToken(FABRIC_SCOPE)).token, input.fabricAccessToken);
  assert.equal((await credential.getToken(SQL_SCOPE)).token, input.sqlAccessToken);
  for (const scope of ['https://graph.microsoft.com/.default', [FABRIC_SCOPE, SQL_SCOPE]]) {
    await assert.rejects(credential.getToken(scope), error => error.code === 'CREDENTIAL_SCOPE_DENIED');
  }
  await assert.rejects(credential.getToken(SQL_SCOPE, { tenantId: id(99) }), error => error.code === 'CREDENTIAL_SCOPE_DENIED');
  time = input.sqlExpiresOnTimestamp + 1;
  await assert.rejects(credential.getToken(SQL_SCOPE), error => error.code === 'TOKEN_EXPIRED');
  credential.dispose();
  assert.equal(context.sqlAccessToken, '');
  await assert.rejects(credential.getToken(FABRIC_SCOPE), error => error.code === 'CREDENTIAL_SCOPE_DENIED');
});

test('upstream/SQL failures close the pool, return explicit errors and never echo secret values', async () => {
  for (const settings of [{ sqlFailure: true }, { notebookFailure: true }]) {
    const f = fixture(settings);
    await assert.rejects(executeFabricCommand('--fabric-postprovision', f.input, f), error => {
      assert.ok(!error.message.includes(f.input.fabricAccessToken));
      assert.ok(!error.message.includes(f.input.sqlAccessToken));
      return ['SCHEMA_INITIALIZATION_FAILED', 'NOTEBOOK_INITIALIZATION_FAILED'].includes(error.code);
    });
    assert.equal(f.closes, 1);
  }
});

test('analysis run and status reuse current helpers explicitly without automatically scheduling or echoing API bodies', async () => {
  const f = fixture();
  const result = await executeFabricCommand('--fabric-run-analysis', { ...f.input, notebookId }, f);
  assert.equal(result.jobId, jobId);
  assert.equal(result.status, 'Accepted');
  assert.equal(f.pools.length, 0);
  const status = await executeFabricCommand('--fabric-analysis-status', { ...f.input, notebookId, jobId }, f);
  assert.equal(status.status, 'Completed');
  assert.equal(status.jobId, jobId);
  assert.ok(!JSON.stringify(status).includes(f.input.fabricAccessToken));
  assert.ok(!f.calls.some(call => call.route.includes('schedules')));
});

test('failed analysis jobs do not return a successful completion code', async () => {
  const f = fixture({ status: 'Failed' });
  await assert.rejects(executeFabricCommand('--fabric-analysis-status', { ...f.input, notebookId, jobId }, f),
    error => error.code === 'NOTEBOOK_JOB_FAILED');
});

test('stdin accepts only one UTF-8 JSON object at most 64 KiB and does not echo parser input', async () => {
  assert.deepEqual(await readStdinJson(Readable.from(['{"schemaVersion":1}'])), { schemaVersion: 1 });
  await assert.rejects(readStdinJson(Readable.from([Buffer.alloc(65537, 65)])), error => error.code === 'INPUT_TOO_LARGE');
  const secret = 'synthetic-do-not-echo';
  await assert.rejects(readStdinJson(Readable.from([`{"token":"${secret}"`])), error => {
    assert.ok(!error.message.includes(secret));
    return error.code === 'INVALID_JSON';
  });
  await assert.rejects(readStdinJson(Readable.from(['{} {}'])), error => error.code === 'INVALID_JSON');
});

test('CLI invalid provisioning/secret argv never starts a web server and returns only safe errors', async () => {
  const original = net.Server.prototype.listen;
  net.Server.prototype.listen = () => { throw new Error('A provisioning command tried to start a server.'); };
  try {
    for (const [argv, text] of [[['--fabric-postprovision'], '{}'],
      [['--fabric-postprovision', 'synthetic-argv-secret'], '{}']]) {
      let stdout = '', stderr = '';
      const code = await main(argv, { stdin: Readable.from([text]),
        stdout: { write: value => { stdout += value; } }, stderr: { write: value => { stderr += value; } } });
      assert.notEqual(code, 0);
      assert.equal(stdout, '');
      assert.ok(!stderr.includes('synthetic-argv-secret'));
      assert.ok(JSON.parse(stderr).error.code);
    }
  } finally { net.Server.prototype.listen = original; }
});

test('real Fabric SQL schema retains its authoritative hash and analysis has only the approved mirror-readiness resource guard', async () => {
  const provenance = JSON.parse(await readFile(new URL('../../source-provenance.json', import.meta.url), 'utf8'));
  const bytes = await readFile(new URL('../fabric/alerts.sql', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), provenance.files['fabric/alerts.sql'].sha256);
  const analysis = await readFile(new URL('../fabric/consumption-analysis.py', import.meta.url), 'utf8');
  assert.match(analysis, /def wait_for_source_delta_tables/);
  assert.match(analysis, /timeout_seconds=600/);
});
