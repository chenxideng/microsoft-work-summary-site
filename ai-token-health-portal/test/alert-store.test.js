import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertStore } from '../alert-store.js';
import { createFabricSetup } from '../setup-fabric.js';
import { alertWindow, evaluateAlert } from '../alerts.js';

const tenant = '11111111-1111-4111-8111-111111111111', owner = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const identity = { tenantId: tenant, objectId: owner };
const env = { ALERT_TENANT_ID: tenant, ALERT_SQL_SERVER: 'fixture.invalid', ALERT_SQL_DATABASE: 'fixture' };
const now = new Date('2026-11-11T04:43:00Z');
const rule = { id, tenantId: tenant, ownerId: owner, version: 1, metric: 'tokens', kind: 'threshold',
  threshold: 1000, consecutive: 1, cooldownMinutes: 60, windowMinutes: 30, enabled: true };

function fixture(answer = () => ({ recordset: [], rowsAffected: [1] })) {
  const calls = [], transactions = [], configurations = [];
  class Request {
    constructor() { this.parameters = {}; }
    input(name, _type, value) { this.parameters[name] = value; return this; }
    async query(query) { const call = { query, parameters: this.parameters }; calls.push(call); return answer(call); }
  }
  class Pool {
    constructor(configuration) { configurations.push(configuration); }
    async connect() {}
    async close() {}
    request() { return new Request(); }
  }
  class Transaction {
    async begin(level) { transactions.push(['begin', level]); }
    async commit() { transactions.push(['commit']); }
    async rollback() { transactions.push(['rollback']); }
  }
  return { calls, transactions, configurations,
    options: { credential: { getToken: async () => ({ token: 'fixture' }) }, driver: {
      ConnectionPool: Pool, Request, Transaction, UniqueIdentifier: 'uuid', Int: 'int', Bit: 'bit', DateTime2: 'date',
      NVarChar: value => value, MAX: 'max', ISOLATION_LEVEL: { SERIALIZABLE: 'serializable' }
    } } };
}
test('Fabric SQL reader parameterizes both identity boundaries and uses verified encrypted transport', async () => {
  const mock = fixture();
  const store = createAlertStore(env, mock.options);
  assert.deepEqual(await store.list(identity), { rules: [], events: [] });
  assert.equal(store.status, 'connected');
  for (const call of mock.calls) {
    assert.match(call.query, /tenant_id=@tenant AND owner_id=@owner/);
    assert.equal(call.parameters.tenant, tenant); assert.equal(call.parameters.owner, owner);
  }
  assert.deepEqual(mock.configurations[0].options, { encrypt: true, trustServerCertificate: false });
  const count = mock.calls.length;
  await assert.rejects(store.list({ ...identity, tenantId: owner }), /not enabled for your tenant/);
  assert.equal(mock.calls.length, count);
});
test('stale policy updates roll back rather than overwrite newer configuration or report success', async () => {
  const mock = fixture(() => ({ recordset: [], rowsAffected: [0] }));
  const store = createAlertStore(env, mock.options);
  await assert.rejects(store.save(identity, { ...rule, version: 2 }, 1), error => error.status === 409);
  assert.deepEqual(mock.transactions, [['begin', 'serializable'], ['rollback']]);
  assert.ok(mock.calls.every(call => !call.query.includes('INSERT INTO dbo.alert_events')));
  assert.equal(store.status, 'connected');
});

test('policy saves commit only after tenant/owner-scoped SQL readback matches the requested revision and flags', async () => {
  const changed = { ...rule, version: 2, threshold: 2000, cooldownMinutes: 120, enabled: false };
  const mock = fixture(({ query }) => query.startsWith('SELECT policy,version,enabled')
    ? { recordset: [{ policy: JSON.stringify(changed), version: 2, enabled: false }] }
    : { recordset: [], rowsAffected: [1] });
  const saved = await createAlertStore(env, mock.options).save(identity, changed, 1);
  assert.deepEqual(saved, changed);
  assert.notEqual(saved, changed);
  assert.deepEqual(mock.transactions, [['begin', 'serializable'], ['commit']]);
  const readback = mock.calls.at(-1);
  assert.match(readback.query, /id=@id AND tenant_id=@tenant AND owner_id=@owner/);
  assert.equal(readback.parameters.tenant, tenant);
  assert.equal(readback.parameters.owner, owner);
  assert.equal(readback.parameters.id, id);
});

test('missing, corrupt or mismatched policy readback and failed audits roll back instead of claiming saved', async () => {
  for (const result of [[], [{ policy: '{', version: 1, enabled: true }],
    [{ policy: JSON.stringify({ ...rule, threshold: 9999 }), version: 1, enabled: true }],
    [{ policy: JSON.stringify(rule), version: 2, enabled: true }],
    [{ policy: JSON.stringify(rule), version: 1, enabled: false }]]) {
    const mock = fixture(({ query }) => query.startsWith('SELECT policy,version,enabled')
      ? { recordset: result } : { recordset: [], rowsAffected: [1] });
    const store = createAlertStore(env, mock.options);
    await assert.rejects(store.save(identity, rule), error => error.status === 503);
    assert.deepEqual(mock.transactions, [['begin', 'serializable'], ['rollback']]);
    assert.equal(store.status, 'unavailable');
  }
  const mock = fixture(({ query }) => {
    if (query.startsWith('INSERT INTO dbo.alert_events')) throw new Error('fixture audit write rejected');
    return { recordset: [], rowsAffected: [1] };
  });
  await assert.rejects(createAlertStore(env, mock.options).save(identity, rule), /audit write rejected/);
  assert.deepEqual(mock.transactions, [['begin', 'serializable'], ['rollback']]);
  assert(mock.calls.every(call => !call.query.startsWith('SELECT policy,version,enabled')));
});

test('foreign policy owner/tenant and incoherent versions are rejected before acquiring a SQL connection', async () => {
  const mock = fixture();
  const store = createAlertStore(env, mock.options);
  for (const candidate of [{ ...rule, ownerId: tenant }, { ...rule, tenantId: owner }]) {
    await assert.rejects(store.save(identity, candidate), error => error.status === 403);
  }
  for (const [candidate, expected] of [[rule, 1], [{ ...rule, version: 3 }, 1],
    [{ ...rule, version: 0 }, null], [{ ...rule, version: 2 }, null]]) {
    await assert.rejects(store.save(identity, candidate, expected), error => error.status === 400);
  }
  assert.equal(mock.configurations.length, 0);
  assert.equal(mock.calls.length, 0);
});
test('completed source windows are deduplicated across restarted store instances before state or notification writes', async () => {
  const evaluatedAt = now.toISOString();
  const evaluation = { status: 'breached', evaluatedAt, sourceObservedAt: '2026-11-11T04:30:00Z', value: 1200 };
  const mock = fixture(() => ({ recordset: [{ state: JSON.stringify({ evaluatedAt: '2026-11-11T04:40:00Z', evaluation }) }] }));
  for (let i = 0; i < 2; i++) {
    const store = createAlertStore(env, mock.options);
    await store.recordEvaluation(rule, { ...evaluation, evaluatedAt: new Date(+now + i * 1000).toISOString() }, []);
  }
  assert.equal(mock.calls.length, 2);
  assert.ok(mock.calls.every(call => call.query.startsWith('SELECT state')));
  assert.ok(mock.transactions.every(call => call[0] !== 'rollback'));
});
test('Fabric SQL computes window aggregation and missing coverage remains unavailable', async () => {
  const mock = fixture(() => ({ recordset: [{ n: 0, coverage: 6, total: 1200 }] }));
  const store = createAlertStore(env, mock.options);
  const observation = await store.analyze(rule, { samples: [] }, now);
  assert.equal(evaluateAlert(rule, observation, now).value, 1200);
  assert.equal(evaluateAlert(rule, observation, now).analysisSource, 'Fabric SQL Database SUM/COUNT');
  assert.match(mock.calls[0].query, /COUNT\(points.value\).*SUM\(points.value\)/);
  assert.match(mock.calls[0].query, /AS history\(n\)/);
  observation.summaries[0].coverage = 5;
  assert.equal(evaluateAlert(rule, observation, now).status, 'no_data');
  assert.equal(observation.summaries[0].from, alertWindow(rule, now).from);
});
for (const sku of ['F4', 'FT1', 'FTL4', 'FTL64']) test(`Fabric setup provisions only approved ${sku} capacity and is rerunnable`, async () => {
  const calls = [], capacityId = tenant, workspaceId = owner;
  let created = false, items = false;
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) },
    fetcher: async (target, init) => {
      const url = new URL(target); calls.push({ url, method: init.method });
      assert.equal(url.origin, 'https://api.fabric.microsoft.com');
      let body;
      if (url.pathname === '/v1/capacities') body = { value: [{ id: capacityId, sku, state: 'Active' }] };
      else if (url.pathname === '/v1/workspaces' && init.method === 'GET') body = { value: created ? [{ id: workspaceId, displayName: 'AI-Consumption-Control-Tower', capacityId }] : [] };
      else if (url.pathname === '/v1/workspaces' && init.method === 'POST') {
        assert.deepEqual(JSON.parse(init.body), { displayName: 'AI-Consumption-Control-Tower', capacityId });
        created = true; body = { id: workspaceId, capacityId };
      } else if (url.pathname === `/v1/workspaces/${workspaceId}`) body = { id: workspaceId, capacityId };
      else if (url.pathname.endsWith('/sqlDatabases')) body = init.method === 'POST' ? { id } : { value: items ? [{ id, displayName: 'AIControlTower' }] : [] };
      else if (url.pathname.endsWith('/lakehouses')) {
        body = init.method === 'POST' ? { id } : { value: items ? [{ id, displayName: 'ai_consumption_history' }] : [] };
        if (init.method === 'POST') items = true;
      } else throw new Error('Unexpected fixture URL.');
      return new Response(JSON.stringify(body), { status: init.method === 'POST' ? 201 : 200 });
    } });
  const result = await setup.provision(capacityId);
  assert.equal(result.workspaceId, workspaceId);
  const writes = calls.filter(call => call.method === 'POST').length;
  await setup.provision(capacityId);
  assert.equal(calls.filter(call => call.method === 'POST').length, writes);
  assert.equal(writes, 3);
});
test('Fabric setup assigns an unassigned workspace and waits for verified completion', async () => {
  const capacityId = tenant, workspaceId = owner;
  let assigned = false, polls = 0, writes = 0;
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) }, pause: async () => {},
    fetcher: async (target, init) => {
      const { pathname } = new URL(target);
      if (pathname === '/v1/capacities') return Response.json({ value: [{ id: capacityId, sku: 'FTL64', state: 'Active' }] });
      if (pathname === '/v1/workspaces') return Response.json({ value: [{ id: workspaceId, displayName: 'AI-Consumption-Control-Tower' }] });
      if (pathname.endsWith('/assignToCapacity')) {
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(init.body), { capacityId });
        assigned = true;
        return new Response(null, { status: 202, headers: { 'Retry-After': '1' } });
      }
      if (pathname === `/v1/workspaces/${workspaceId}`) {
        if (assigned) polls++;
        return Response.json({ id: workspaceId, ...(assigned ? { capacityId, capacityAssignmentProgress: polls < 2 ? 'InProgress' : 'Completed' } : {}) });
      }
      assert.equal(polls, 2);
      if (init.method === 'POST') writes++;
      return Response.json(init.method === 'POST' ? { id } : { value: [] });
    } });
  assert.equal((await setup.provision(capacityId)).workspaceId, workspaceId);
  assert.equal(writes, 2);
});
test('Fabric setup refuses to move an existing workspace to another capacity', async () => {
  let writes = 0;
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) },
    fetcher: async (target, init) => {
      if (init.method !== 'GET') writes++;
      return Response.json(new URL(target).pathname.endsWith('/capacities')
        ? { value: [{ id: tenant, sku: 'FTL64', state: 'Active' }] }
        : { value: [{ id: owner, displayName: 'AI-Consumption-Control-Tower', capacityId: owner }] });
    } });
  await assert.rejects(setup.provision(tenant), /refusing reassignment/);
  assert.equal(writes, 0);
});
test('Fabric setup refuses foreign continuation URLs before forwarding credentials', async () => {
  let tokens = 0;
  const setup = createFabricSetup({ credential: { getToken: async () => { tokens++; return { token: 'fixture' }; } },
    fetcher: async () => new Response(JSON.stringify({ value: [], continuationUri: 'https://foreign.invalid/v1/capacities' })) });
  await assert.rejects(setup.discover(), /Untrusted Fabric URL/);
  assert.equal(tokens, 1);
});
for (const operationOrigin of ['https://api.fabric.microsoft.com', 'https://df-msit-scus-redirect.analysis.windows.net'])
test(`Fabric setup normalizes ${operationOrigin} opaque operations and preserves their query parameters`, async () => {
  const capacityId = tenant, workspaceId = owner;
  const paths = [];
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) }, pause: async () => {},
    fetcher: async (target, init) => {
      const url = new URL(target);
      assert.equal(url.origin, 'https://api.fabric.microsoft.com');
      if (url.pathname === '/v1/capacities') return Response.json({ value: [{ id: capacityId, sku: 'FTL64', state: 'Active' }] });
      if (url.pathname === '/v1/workspaces' && init.method === 'GET') return Response.json({ value: [] });
      if (url.pathname === '/v1/workspaces') return new Response(null, { status: 202,
        headers: { Location: `${operationOrigin}/v1/operations/opaque-operation_123?route=fixture` } });
      if (url.pathname.startsWith('/v1/operations/')) {
        paths.push(url.pathname);
        assert.equal(url.searchParams.get('route'), 'fixture');
        return Response.json(url.pathname.endsWith('/result') ? { id: workspaceId, capacityId } : { status: 'Succeeded' });
      }
      if (url.pathname === `/v1/workspaces/${workspaceId}`) return Response.json({ id: workspaceId, capacityId });
      return Response.json(init.method === 'POST' ? { id } : { value: [] });
    } });
  assert.equal((await setup.provision(capacityId)).workspaceId, workspaceId);
  assert.deepEqual(paths, ['/v1/operations/opaque-operation_123', '/v1/operations/opaque-operation_123/result']);
});
test('Fabric analysis creates an executable scoped notebook once without replacing existing edits', async () => {
  let created = false, writes = 0;
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) },
    fetcher: async (target, init) => {
      const { pathname } = new URL(target);
      if (pathname === `/v1/workspaces/${owner}`) return Response.json({
        displayName: 'AI-Consumption-Control-Tower', capacityId: tenant,
        oneLakeEndpoints: { dfsEndpoint: 'https://msit-westcentralus-onelake.dfs.fabric.microsoft.com' }
      });
      if (pathname === '/v1/capacities') return Response.json({ value: [{ id: tenant, sku: 'FTL64', state: 'Active' }] });
      if (pathname.endsWith('/sqlDatabases')) return Response.json({ value: [{ id, displayName: 'AIControlTower' }] });
      if (pathname.endsWith('/lakehouses')) return Response.json({ value: [{ id: tenant, displayName: 'ai_consumption_history' }] });
      if (pathname.endsWith(`/lakehouses/${tenant}`)) return Response.json({ id: tenant,
        properties: { oneLakeTablesPath: `https://msit-onelake.dfs.fabric.microsoft.com/${owner}/${tenant}/Tables` } });
      assert.ok(pathname.endsWith('/notebooks'));
      if (init.method === 'GET') return Response.json({ value: created ? [{ id, displayName: 'AI Consumption - Analyze and Archive' }] : [] });
      writes++;
      const body = JSON.parse(init.body);
      const notebook = JSON.parse(Buffer.from(body.definition.parts[0].payload, 'base64').toString());
      assert.equal(notebook.nbformat, 4);
      assert.equal(notebook.metadata.kernelspec.name, 'synapse_pyspark');
      assert.match(notebook.cells[0].source.join(''), new RegExp(`${id}/Tables/dbo`));
      assert.match(notebook.cells[0].source.join(''), new RegExp(`${tenant}/Tables`));
      const program = notebook.cells[1].source.join('');
      assert.match(program, /whenNotMatchedInsertAll/);
      assert.match(program, /"no_data" if window_count == 0/);
      assert.match(program, /notebookutils\.notebook\.exit/);
      created = true;
      return Response.json({ id }, { status: 201 });
    } });
  assert.equal((await setup.analysis(owner)).reused, false);
  assert.equal((await setup.analysis(owner)).reused, true);
  assert.equal(writes, 1);
});
test('Fabric notebook jobs are polled only through the trusted API, including regional job locations', async () => {
  const calls = [];
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) },
    fetcher: async (target, init) => {
      const url = new URL(target);
      assert.equal(url.origin, 'https://api.fabric.microsoft.com');
      calls.push(url.pathname);
      if (url.pathname.endsWith(`/notebooks/${id}`)) return Response.json({ displayName: 'AI Consumption - Analyze and Archive' });
      if (init.method === 'POST') return new Response(null, { status: 202, headers: {
        Location: `https://df-msit-scus-redirect.analysis.windows.net/v1/workspaces/${owner}/items/${id}/jobs/instances/${tenant}`
      } });
      assert.equal(url.searchParams.get('beta'), 'true');
      assert.equal(url.pathname, `/v1/workspaces/${owner}/notebooks/${id}/jobs/execute/instances/${tenant}`);
      return Response.json({ id: tenant, status: 'Completed', properties: { exitValue: '{"data_status":"no_data"}' } });
    } });
  const job = await setup.runAnalysis(owner, id);
  assert.equal(job.jobId, tenant);
  const result = await setup.analysisStatus(owner, id, tenant);
  assert.equal(result.status, 'Completed');
  assert.equal(JSON.parse(result.properties.exitValue).data_status, 'no_data');
  assert.equal(calls.length, 3);
});
test('Fabric analysis rejects unrelated workspaces and notebooks without executing jobs', async () => {
  let writes = 0;
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) },
    fetcher: async (target, init) => {
      if (init.method === 'POST') writes++;
      return Response.json(new URL(target).pathname.endsWith('/capacities') ? { value: [] } : { displayName: 'unrelated' });
    } });
  await assert.rejects(setup.analysis(owner), /dedicated workspace/);
  await assert.rejects(setup.runAnalysis(owner, id), /unrelated notebook/);
  assert.equal(writes, 0);
});
test('Fabric analysis scheduling is bounded, idempotent and preserves existing settings', async () => {
  let schedule, writes = 0;
  const setup = createFabricSetup({ credential: { getToken: async () => ({ token: 'fixture' }) },
    fetcher: async (target, init) => {
      if (new URL(target).pathname.endsWith(`/notebooks/${id}`)) return Response.json({ displayName: 'AI Consumption - Analyze and Archive' });
      if (init.method === 'GET') return Response.json({ value: schedule ? [schedule] : [] });
      writes++;
      schedule = { id: tenant, ...JSON.parse(init.body) };
      schedule.configuration.endDateTime = schedule.configuration.endDateTime.replace(/Z$/, '');
      return Response.json(schedule, { status: 201 });
    } });
  const expiry = new Date(Date.now() + 86400000).toISOString();
  assert.equal((await setup.scheduleAnalysis(owner, id, expiry)).reused, false);
  const reused = await setup.scheduleAnalysis(owner, id, expiry);
  assert.equal(reused.reused, true);
  assert.equal(reused.configuration.interval, 30);
  assert.equal(reused.configuration.localTimeZoneId, 'UTC');
  assert.equal(`${reused.configuration.endDateTime}Z`, expiry);
  assert.equal(writes, 1);
  schedule.enabled = false;
  await assert.rejects(setup.scheduleAnalysis(owner, id, expiry), /refusing to replace/);
  schedule.enabled = true;
  delete schedule.configuration.endDateTime;
  await assert.rejects(setup.scheduleAnalysis(owner, id, expiry), /refusing to replace/);
  await assert.rejects(setup.scheduleAnalysis(owner, id, 'invalid'), /next 30 days/);
  await assert.rejects(setup.scheduleAnalysis(owner, id, expiry.replace(/Z$/, '')), /UTC expiry/);
  await assert.rejects(setup.scheduleAnalysis(owner, id, new Date(Date.now() + 31 * 86400000).toISOString()), /next 30 days/);
  assert.equal(writes, 1);
});
