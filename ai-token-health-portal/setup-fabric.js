import { AzureCliCredential } from '@azure/identity';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createAlertStore } from './alert-store.js';

const origin = 'https://api.fabric.microsoft.com';
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const sameId = (left, right) => typeof left === 'string' && typeof right === 'string'
  && guid.test(left) && guid.test(right) && left.toLowerCase() === right.toLowerCase();

export function normalizeFabricSqlServer(value) {
  if (typeof value !== 'string' || value.trim() !== value) throw new Error('Invalid Fabric SQL endpoint.');
  const server = (value.endsWith(',1433') ? value.slice(0, -5) : value).toLowerCase();
  if (server.length > 253 || !server.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    || !['.database.fabric.microsoft.com', '.msit-database.fabric.microsoft.com']
      .some(suffix => server.endsWith(suffix) && server.length > suffix.length)) {
    throw new Error('Invalid Fabric SQL endpoint.');
  }
  return server;
}

export function createFabricSetup({ credential, fetcher = fetch, pause = wait }) {
  const request = async (target, method = 'GET', body) => {
    const url = new URL(target, `${origin}/v1/`);
    if (url.origin !== origin || !url.pathname.startsWith('/v1/') || url.username || url.password || url.hash) throw new Error('Untrusted Fabric URL.');
    const token = await credential.getToken(`${origin}/.default`);
    const response = await fetcher(url.href, { method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) {
      const data = await response.json();
      throw new Error(`Fabric ${method} ${url.pathname}: HTTP ${response.status} (${data.errorCode || 'request_failed'}).`);
    }
    return response;
  };
  const list = async target => {
    const result = [], visited = new Set();
    let next = target;
    while (next) {
      if (visited.has(next) || visited.size >= 100) throw new Error('Fabric pagination limit exceeded.');
      visited.add(next);
      const body = await (await request(next)).json();
      if (!Array.isArray(body.value)) throw new Error('Invalid Fabric inventory.');
      result.push(...body.value);
      next = body.continuationUri || null;
    }
    return result;
  };
  const create = async (target, body) => {
    const response = await request(target, 'POST', body);
    if (response.status !== 202) return response.status === 204 ? null : response.json();
    const location = response.headers.get('location');
    if (!location) throw new Error('Missing Fabric operation location; inspect the item inventory before retrying creation.');
    const returned = new URL(location, origin);
    if (returned.protocol !== 'https:' || returned.port
      || (returned.origin !== origin && !/^[a-z0-9-]+\.analysis\.windows\.net$/.test(returned.hostname))
      || !/^\/v1\/operations\/[^/]+$/.test(returned.pathname)
      || returned.username || returned.password || returned.hash) throw new Error('Invalid Fabric operation location.');
    const operation = new URL(`${returned.pathname}${returned.search}`, origin);
    let delay = Math.min(Math.max(Number(response.headers.get('retry-after')) || 5, 1), 60);
    for (let attempt = 0; attempt < 30; attempt++) {
      await pause(delay * 1000);
      const status = await request(operation.href), state = await status.json();
      if (state.status === 'Succeeded') {
        const result = new URL(operation.href);
        result.pathname += '/result';
        return (await request(result.href)).json();
      }
      if (['Failed', 'Cancelled'].includes(state.status)) throw new Error(`Fabric operation ${state.status}.`);
      delay = Math.min(Math.max(Number(status.headers.get('retry-after')) || 5, 1), 60);
    }
    throw new Error('Fabric operation is still pending. Inspect its status before retrying creation.');
  };
  return {
    async validateTarget(context) {
      if (!['workspaceId', 'capacityId', 'sqlDatabaseId', 'lakehouseId']
        .every(key => typeof context[key] === 'string' && guid.test(context[key]))
        || typeof context.workspaceName !== 'string' || !context.workspaceName
        || context.sqlPort !== 1433) throw new Error('Provide the explicit Fabric target.');
      const workspace = await (await request(`workspaces/${context.workspaceId}`)).json();
      if (!sameId(workspace.id, context.workspaceId) || workspace.displayName !== context.workspaceName
        || !sameId(workspace.capacityId, context.capacityId)) throw new Error('Workspace target differs.');
      const capacity = (await list('capacities')).find(item => sameId(item.id, context.capacityId));
      if (!capacity || capacity.state !== 'Active' || !['FT1', 'FTL4', 'FTL64'].includes(capacity.sku)) {
        throw new Error('An explicitly approved existing active Trial capacity is required.');
      }
      const database = await (await request(`workspaces/${context.workspaceId}/sqlDatabases/${context.sqlDatabaseId}`)).json();
      const lakehouse = await (await request(`workspaces/${context.workspaceId}/lakehouses/${context.lakehouseId}`)).json();
      if (!sameId(database.id, context.sqlDatabaseId) || database.displayName !== 'AIControlTower'
        || (database.workspaceId && !sameId(database.workspaceId, context.workspaceId))
        || !sameId(lakehouse.id, context.lakehouseId) || lakehouse.displayName !== 'ai_consumption_history'
        || (lakehouse.workspaceId && !sameId(lakehouse.workspaceId, context.workspaceId))) {
        throw new Error('SQL Database or Lakehouse target differs.');
      }
      const sqlServer = normalizeFabricSqlServer(database.properties?.serverFqdn);
      const sqlDatabase = database.properties?.databaseName;
      if (sqlServer !== context.sqlServer || typeof sqlDatabase !== 'string'
        || sqlDatabase !== context.sqlDatabase) throw new Error('SQL endpoint target differs.');
      return { sqlServer, sqlDatabase, sqlPort: 1433 };
    },
    async discover() {
      const capacities = await list('capacities');
      const workspaces = await list('workspaces');
      return { capacities: capacities.map(({ id, displayName, sku, state, region }) => ({ id, displayName, sku, state, region })),
        workspaces: workspaces.map(({ id, displayName, capacityId }) => ({ id, displayName, capacityId })) };
    },
    async provision(capacityId, name = 'AI-Consumption-Control-Tower') {
      if (!guid.test(capacityId) || !/^[A-Za-z0-9-]{1,80}$/.test(name)) throw new Error('Provide an approved capacity ID and a simple workspace name.');
      const capacities = await list('capacities');
      const capacity = capacities.find(item => item.id === capacityId);
      if (!capacity || capacity.state !== 'Active' || !['F4', 'FT1', 'FTL4', 'FTL64'].includes(capacity.sku)) throw new Error('The explicitly approved capacity must be active F4 or Trial. No paid capacity will be purchased.');
      const workspaces = (await list('workspaces')).filter(item => item.displayName === name);
      if (workspaces.length > 1) throw new Error('Ambiguous workspace name.');
      let workspace = workspaces[0];
      if (!workspace) workspace = await create('workspaces', { displayName: name, capacityId });
      if (workspace.capacityId && workspace.capacityId !== capacityId) throw new Error('Existing workspace uses a different capacity; refusing reassignment.');
      if (!guid.test(workspace.id)) throw new Error('Fabric returned an invalid workspace ID.');
      let assigned = await (await request(`workspaces/${workspace.id}`)).json();
      if (assigned.capacityId && assigned.capacityId !== capacityId) throw new Error('Existing workspace uses a different capacity; refusing reassignment.');
      let assignmentDelay = 5;
      if (!assigned.capacityId && assigned.capacityAssignmentProgress !== 'InProgress') {
        const response = await request(`workspaces/${workspace.id}/assignToCapacity`, 'POST', { capacityId });
        assignmentDelay = Math.min(Math.max(Number(response.headers.get('retry-after')) || 5, 1), 60);
      }
      for (let attempt = 0; attempt < 30; attempt++) {
        if (assigned.capacityId === capacityId && (!assigned.capacityAssignmentProgress || assigned.capacityAssignmentProgress === 'Completed')) break;
        if (assigned.capacityAssignmentProgress === 'Failed') throw new Error('Workspace capacity assignment failed.');
        if (attempt === 29) throw new Error('Workspace capacity assignment has not been verified; inspect its status before retrying.');
        await pause(assignmentDelay * 1000);
        assigned = await (await request(`workspaces/${workspace.id}`)).json();
        if (assigned.capacityId && assigned.capacityId !== capacityId) throw new Error('Workspace capacity changed unexpectedly; refusing to create items.');
      }
      const databases = (await list(`workspaces/${workspace.id}/sqlDatabases`)).filter(item => item.displayName === 'AIControlTower');
      const lakehouses = (await list(`workspaces/${workspace.id}/lakehouses`)).filter(item => item.displayName === 'ai_consumption_history');
      if (databases.length > 1 || lakehouses.length > 1) throw new Error('Ambiguous Fabric item names.');
      const database = databases[0] || await create(`workspaces/${workspace.id}/sqlDatabases`, { displayName: 'AIControlTower' });
      const lakehouse = lakehouses[0] || await create(`workspaces/${workspace.id}/lakehouses`, { displayName: 'ai_consumption_history' });
      return { workspaceId: workspace.id, capacityId, databaseId: database.id, lakehouseId: lakehouse.id,
        workspaceUrl: `https://app.fabric.microsoft.com/groups/${workspace.id}/list`,
        next: 'Configure the writable SQL database endpoint, initialize the schema, and grant the dedicated service identity only the required data permissions.' };
    },
    async analysis(workspaceId, {
      expectedWorkspaceName = 'AI-Consumption-Control-Tower',
      expectedCapacityId, expectedSqlDatabaseId, expectedLakehouseId
    } = {}) {
      if (!guid.test(workspaceId)) throw new Error('Provide the dedicated workspace ID.');
      if (typeof expectedWorkspaceName !== 'string' || !expectedWorkspaceName
        || [expectedCapacityId, expectedSqlDatabaseId, expectedLakehouseId]
          .some(id => id !== undefined && (typeof id !== 'string' || !guid.test(id)))) {
        throw new Error('Invalid explicit analysis target.');
      }
      const workspace = await (await request(`workspaces/${workspaceId}`)).json();
      const capacity = (await list('capacities')).find(item => item.id === workspace.capacityId);
      if (workspace.displayName !== expectedWorkspaceName
        || (expectedCapacityId && !sameId(workspace.capacityId, expectedCapacityId))
        || !capacity || capacity.state !== 'Active'
        || !['F4', 'FT1', 'FTL4', 'FTL64'].includes(capacity.sku)) throw new Error('Analysis requires the dedicated workspace on approved active F4/Trial capacity.');
      const databases = (await list(`workspaces/${workspaceId}/sqlDatabases`)).filter(item => item.displayName === 'AIControlTower');
      const lakehouses = (await list(`workspaces/${workspaceId}/lakehouses`)).filter(item => item.displayName === 'ai_consumption_history');
      if (databases.length !== 1 || lakehouses.length !== 1
        || !guid.test(databases[0].id) || !guid.test(lakehouses[0].id)) throw new Error('Initialize uniquely named SQL Database and Lakehouse items first.');
      if ((expectedSqlDatabaseId && !sameId(databases[0].id, expectedSqlDatabaseId))
        || (expectedLakehouseId && !sameId(lakehouses[0].id, expectedLakehouseId))) {
        throw new Error('Analysis SQL Database or Lakehouse target differs.');
      }
      const lakehouse = await (await request(`workspaces/${workspaceId}/lakehouses/${lakehouses[0].id}`)).json();
      const dfs = new URL(workspace.oneLakeEndpoints.dfsEndpoint);
      const tables = new URL(lakehouse.properties.oneLakeTablesPath);
      for (const url of [dfs, tables]) {
        if (url.protocol !== 'https:' || !/^(?:[a-z0-9-]+-)?onelake\.dfs\.fabric\.microsoft\.com$/.test(url.hostname)
          || url.port || url.username || url.password || url.search || url.hash) throw new Error('Invalid OneLake endpoint.');
      }
      if (dfs.pathname !== '/' || tables.pathname !== `/${workspaceId}/${lakehouse.id}/Tables`) throw new Error('Unexpected OneLake item path.');
      const name = 'AI Consumption - Analyze and Archive';
      const notebooks = (await list(`workspaces/${workspaceId}/notebooks`)).filter(item => item.displayName === name);
      if (notebooks.length > 1) throw new Error('Ambiguous analysis notebook name.');
      const source = await readFile(new URL('./fabric/consumption-analysis.py', import.meta.url), 'utf8');
      const definition = {
        nbformat: 4, nbformat_minor: 5,
        metadata: { language_info: { name: 'python' }, kernelspec: { name: 'synapse_pyspark', display_name: 'Synapse PySpark' } },
        cells: [
          { cell_type: 'code', execution_count: null, outputs: [], metadata: { tags: ['parameters'] },
            source: [`source_root = ${JSON.stringify(`abfss://${workspaceId}@${dfs.hostname}/${databases[0].id}/Tables/dbo`)}\n`,
              `target_root = ${JSON.stringify(`abfss://${workspaceId}@${tables.hostname}/${lakehouse.id}/Tables`)}\n`] },
          { cell_type: 'code', execution_count: null, outputs: [], metadata: {}, source: source.split(/(?<=\n)/) }
        ]
      };
      const notebook = notebooks[0] || await create(`workspaces/${workspaceId}/notebooks`, {
        displayName: name, description: 'Archive scoped policy versions, audit events and evaluations; analyze completed windows without inventing Azure usage.',
        definition: { format: 'ipynb', parts: [{ path: 'artifact.content.ipynb',
          payload: Buffer.from(JSON.stringify(definition)).toString('base64'), payloadType: 'InlineBase64' }] }
      });
      if (!guid.test(notebook.id)) throw new Error('Fabric returned an invalid notebook ID.');
      return { workspaceId, notebookId: notebook.id, lakehouseId: lakehouse.id, reused: Boolean(notebooks.length) };
    },
    async runAnalysis(workspaceId, notebookId) {
      if (![workspaceId, notebookId].every(value => guid.test(value))) throw new Error('Provide valid workspace and notebook IDs.');
      const notebook = await (await request(`workspaces/${workspaceId}/notebooks/${notebookId}`)).json();
      if (notebook.displayName !== 'AI Consumption - Analyze and Archive') throw new Error('Refusing to run an unrelated notebook.');
      const response = await request(`workspaces/${workspaceId}/items/${notebookId}/jobs/RunNotebook/instances`, 'POST');
      if (response.status !== 202) throw new Error('Notebook execution was not accepted.');
      const location = new URL(response.headers.get('location') || '', origin);
      const prefix = `/v1/workspaces/${workspaceId}/items/${notebookId}/jobs/instances/`;
      const jobId = location.pathname.startsWith(prefix) ? location.pathname.slice(prefix.length) : '';
      if (!guid.test(jobId)) throw new Error('Missing notebook job ID; inspect existing runs before resubmitting.');
      return { workspaceId, notebookId, jobId, status: 'Accepted' };
    },
    async analysisStatus(workspaceId, notebookId, jobId) {
      if (![workspaceId, notebookId, jobId].every(value => guid.test(value))) throw new Error('Provide valid workspace, notebook and job IDs.');
      return (await request(`workspaces/${workspaceId}/notebooks/${notebookId}/jobs/execute/instances/${jobId}?beta=true`)).json();
    },
    async scheduleAnalysis(workspaceId, notebookId, endDateTime) {
      if (![workspaceId, notebookId].every(value => guid.test(value))) throw new Error('Provide valid workspace and notebook IDs.');
      const now = Date.now(), end = Date.parse(endDateTime);
      if (typeof endDateTime !== 'string' || !endDateTime.endsWith('Z') || !Number.isFinite(end)
        || end <= now + 300000 || end > now + 30 * 86400000) throw new Error('Schedule UTC expiry must be in the next 30 days and at least five minutes away.');
      const notebook = await (await request(`workspaces/${workspaceId}/notebooks/${notebookId}`)).json();
      if (notebook.displayName !== 'AI Consumption - Analyze and Archive') throw new Error('Refusing to schedule an unrelated notebook.');
      const target = `workspaces/${workspaceId}/items/${notebookId}/jobs/RunNotebook/schedules`;
      const schedules = await list(target);
      if (schedules.length > 1) throw new Error('Ambiguous notebook schedules; no schedules were changed.');
      const rawEnd = schedules[0]?.configuration?.endDateTime;
      const existingEnd = typeof rawEnd === 'string'
        ? Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(rawEnd) ? rawEnd : `${rawEnd}Z`) : NaN;
      if (schedules.length && (!schedules[0].enabled || schedules[0].configuration?.type !== 'Cron'
        || schedules[0].configuration.interval !== 30 || schedules[0].configuration.localTimeZoneId !== 'UTC'
        || !Number.isFinite(existingEnd) || existingEnd <= now || existingEnd > end)) {
        throw new Error('Existing notebook schedule differs or expired; refusing to replace it.');
      }
      const schedule = schedules[0] || await create(target, { enabled: true, configuration: {
        type: 'Cron', interval: 30, localTimeZoneId: 'UTC',
        startDateTime: new Date(now + 300000).toISOString(), endDateTime: new Date(end).toISOString()
      } });
      return { workspaceId, notebookId, scheduleId: schedule.id, enabled: schedule.enabled,
        configuration: schedule.configuration, reused: Boolean(schedules.length) };
    }
  };
}

export async function runLegacyFabricSetup() {
  try {
    const mode = process.argv[2] || 'discover';
    const tenantId = process.env.ALERT_TENANT_ID || '16b3c013-d300-468d-ac64-7eda0820b6d3';
    if (!guid.test(tenantId)) throw new Error('Invalid Fabric tenant ID.');
    const credential = new AzureCliCredential({ tenantId, processTimeoutInMs: 15000 });
    if (mode === 'initialize') {
      const store = createAlertStore(process.env, { credential });
      const schema = await readFile(new URL('./fabric/alerts.sql', import.meta.url), 'utf8');
      await store.connect(pool => pool.request().batch(schema));
      console.log('Fabric alert schema initialized.');
    } else {
      const setup = createFabricSetup({ credential });
      let result;
      if (mode === 'discover') result = await setup.discover();
      else if (mode === 'provision') result = await setup.provision(process.argv[3]);
      else if (mode === 'analysis') result = await setup.analysis(process.argv[3]);
      else if (mode === 'run-analysis') result = await setup.runAnalysis(process.argv[3], process.argv[4]);
      else if (mode === 'analysis-status') result = await setup.analysisStatus(process.argv[3], process.argv[4], process.argv[5]);
      else if (mode === 'schedule-analysis') result = await setup.scheduleAnalysis(process.argv[3], process.argv[4], process.argv[5]);
      else throw new Error('Use discover, provision <capacity-id>, initialize, analysis <workspace-id>, run-analysis <workspace-id> <notebook-id>, analysis-status <workspace-id> <notebook-id> <job-id>, or schedule-analysis <workspace-id> <notebook-id> <UTC-expiry>.');
      console.log(JSON.stringify(result, null, 2));
    }

    if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
      runLegacyFabricSetup();
    }
  } catch (error) {
    console.error(error.name === 'CredentialUnavailableError' || error.name === 'AuthenticationError'
      ? 'Fabric authorization is unavailable. Sign in to the target tenant with Azure CLI and grant the required Fabric access, then retry. No paid capacity was created.'
      : error.message);
    process.exitCode = 1;
  }
}
