import test from 'node:test';
import assert from 'node:assert/strict';
import { createAzureReader } from '../azure-data.js';
import { foundryProjectSources } from '../foundry-metrics.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const subscription = '22222222-2222-4222-8222-222222222222';
const account = `/subscriptions/${subscription}/resourceGroups/fixture/providers/Microsoft.CognitiveServices/accounts/foundry`;
const otherAccount = account + '-other';
const now = new Date('2026-11-18T07:42:00.000Z');
const period = { from: '2026-11-18T06:42:00.000Z', to: now.toISOString(), interval: 'PT1M', minutes: 60, endExclusive: true };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const definition = name => ({ name: { value: name }, unit: 'Count', supportedAggregationTypes: ['Total'],
  metricAvailabilities: [{ timeGrain: 'PT1M' }, { timeGrain: 'P1D' }] });
const quiet = { warn() {}, error() {} };
const source = (scope, id, values) => ({ id, scope, period, aggregation: 'Total', unit: 'Count', status: 'available',
  samples: Array.from({ length: 60 }, (_, index) => ({ time: new Date(Date.parse(period.from) + index * 60000).toISOString(),
    value: values[index] ?? null })) });

test('Foundry Tokens pair within each project before summing, preserve zero/gaps and never add cached counters twice', () => {
  const project = (name, input, output) => ({ id: `${account}/projects/${name}`, name,
    sources: [source(`${account}/projects/${name}`, 'input', input), source(`${account}/projects/${name}`, 'output', output)] });
  const projects = [project('a', { 0: 0, 1: 34865, 2: 100 }, { 0: 0, 1: 1904 }),
    project('b', {}, { 2: 200 })];
  projects[0].sources.push({ ...projects[0].sources[0], id: 'cache', value: 8522 });
  const sources = foundryProjectSources({ scope: account, period, queriedAt: now.toISOString(), projects, inventory: { status: 'available' } });
  const tokens = sources.find(item => item.id === 'foundryTokens');
  assert.equal(tokens.telemetryKind, 'foundry-project'); assert.equal(tokens.value, 36769);
  assert.equal(tokens.samples[0].value, 0); assert.equal(tokens.samples[1].value, 36769);
  assert.equal(tokens.samples[2].value, null);
  assert.equal(sources.find(item => item.id === 'foundryInput').samples[2].value, 100);
  assert.equal(sources.find(item => item.id === 'foundryOutput').samples[2].value, 200);
  assert.equal(tokens.projectCoverage.complete, false);
  assert.equal(tokens.samples[1].reportingProjects, 1);
});

function fixture({ nativeTokens = false, foreignProject = false, projectDenied = false, projectExpired = false } = {}) {
  const reads = [];
  return {
    reads,
    fetcher: async target => {
      const url = new URL(target); reads.push(url);
      assert.equal(url.origin, 'https://management.azure.com');
      if (url.pathname === '/subscriptions') return json({ value: [{ subscriptionId: subscription, tenantId: tenant, displayName: 'Fixture', state: 'Enabled' }] });
      if (url.pathname.endsWith('/providers/Microsoft.CognitiveServices/accounts')) return json({ value: [account, otherAccount].map(id => ({
        id, name: id.split('/').at(-1), kind: 'AIServices', location: 'japaneast',
      })) });
      if ([account, otherAccount].includes(url.pathname)) return json({ id: url.pathname, name: 'fixture', kind: 'AIServices', location: 'japaneast',
        properties: url.searchParams.get('api-version') === '2025-06-01' ? { allowProjectManagement: url.pathname === account } : {} });
      if (url.pathname.endsWith('/projects')) return json({ value: [{ id: `${foreignProject ? otherAccount : account}/projects/project-a`, name: 'project-a' }] });
      const project = url.pathname.includes('/projects/');
      if (url.pathname.endsWith('/metricDefinitions')) {
        if (projectDenied && project) return json({}, 403);
        if (projectExpired && project) return json({}, 401);
        return json({ value: (project ? ['AgentInputTokens', 'AgentOutputTokens']
          : ['TotalCalls', ...(nativeTokens ? ['ProcessedPromptTokens', 'GeneratedTokens'] : [])]).map(definition) });
      }
      if (url.pathname.endsWith('/metrics')) {
        const name = url.searchParams.get('metricnames'), interval = url.searchParams.get('interval');
        const [from] = url.searchParams.get('timespan').split('/');
        const value = name === 'AgentInputTokens' ? 100 : name === 'AgentOutputTokens' ? 20
          : name === 'ProcessedPromptTokens' ? 2 : name === 'GeneratedTokens' ? 3 : 1;
        return json({ interval, timespan: url.searchParams.get('timespan').replace(/\.\d{3}Z/g, 'Z'), value: [{ name: { value: name }, unit: 'Count',
          timeseries: [{ data: [{ timeStamp: from, total: value }, { timeStamp: new Date(Date.parse(from) + (interval === 'P1D' ? 86400000 : 60000)).toISOString(), total: 0 }] }] }] });
      }
      if (url.pathname.endsWith('/deployments')) return json({ value: [] });
      if (url.pathname.endsWith('/usageDetails')) return json({ value: [] });
      if (url.pathname.endsWith('/query')) return json({ properties: { columns: [], rows: [] } });
      throw new Error('Unexpected fixture ARM path: ' + url.pathname);
    },
  };
}

test('enabled Foundry accounts read native Project Token metrics separately, while ordinary accounts add no Project requests', async () => {
  const f = fixture();
  const reader = createAzureReader({ ...f, clock: () => now, logger: quiet });
  const result = await reader.trend('fixture-token', subscription, account);
  assert.equal(result.sources.find(item => item.id === 'tokens').status, 'unsupported');
  const project = result.sources.find(item => item.id === 'foundryTokens');
  assert.equal(project.value, 120); assert.equal(project.unit, 'Tokens'); assert.equal(project.observedMinutes, 2);
  assert.equal(project.evidenceScopes[0].id, account + '/projects/project-a');
  assert.deepEqual(f.reads.filter(url => url.pathname.includes('/projects/') && url.pathname.endsWith('/metrics'))
    .map(url => url.searchParams.get('metricnames')).sort(), ['AgentInputTokens', 'AgentOutputTokens']);
  const before = f.reads.length;
  await reader.trend('fixture-token', subscription, otherAccount);
  assert.equal(f.reads.slice(before).some(url => url.pathname.includes('/projects')), false);
});

test('tenant results retain separate Account and Foundry Token series, with truthful resource/Project coverage and no double counting', async () => {
  const f = fixture({ nativeTokens: true });
  const reader = createAzureReader({ ...f, clock: () => now, logger: quiet });
  const result = await reader.aggregate('fixture-token', tenant, { trend: true });
  assert.equal(result.sources.find(item => item.id === 'tokens').value, 10);
  const project = result.sources.find(item => item.id === 'foundryTokens');
  assert.equal(project.value, 120); assert.equal(project.telemetryKind, 'foundry-project');
  assert.equal(project.coverage.readableResources, 1); assert.equal(project.coverage.expectedResources, 2);
  assert.equal(project.coverage.complete, false);
  assert.equal(project.projectCoverage.expectedProjects, 1);
  assert.equal(project.projectCoverage.readableProjects, 1);
  assert.equal(project.evidenceScopes.length, 1);
});

test('daily Project Token sources use exact native daily buckets and do not rewrite Account totals or costs', async () => {
  const f = fixture();
  const reader = createAzureReader({ ...f, clock: () => new Date(now.getTime() + 789), logger: quiet });
  const result = await reader.dashboard('fixture-token', subscription, account, 7);
  const project = result.sources.find(item => item.id === 'foundryTokens');
  assert.equal(project.period.interval, 'P1D'); assert.equal(project.daily.length, 7);
  assert.equal(project.value, 120); assert.equal(project.daily[0].value, 120);
  assert.equal(project.daily[1].value, 0); assert.equal(project.daily[2].value, null);
  assert.equal(project.observedDays, 2); assert.equal(result.overview.observedTokens, null);
  assert.equal(project.period.to, now.toISOString());
  assert.ok(f.reads.filter(url => url.pathname.includes('/projects/') && url.pathname.endsWith('/metrics'))
    .every(url => url.searchParams.get('timespan').endsWith(now.toISOString())));
});

test('Project authorization failures and cross-account inventory are visible, and expired Azure access does not become an empty successful tenant result', async () => {
  for (const [options, expected] of [[{ projectDenied: true }, 'forbidden'], [{ foreignProject: true }, 'unavailable']]) {
    const f = fixture(options);
    const reader = createAzureReader({ ...f, clock: () => now, logger: quiet });
    const result = await reader.trend('fixture-token', subscription, account);
    const project = result.sources.find(item => item.id === 'foundryTokens');
    assert.equal(project.status, expected); assert.equal(project.value, null);
    assert.ok(project.issues.length);
    if (options.foreignProject) assert.equal(f.reads.some(url => url.pathname.startsWith(otherAccount + '/projects/')), false);
  }
  const reader = createAzureReader({ ...fixture({ projectExpired: true }), clock: () => now, logger: quiet });
  await assert.rejects(reader.aggregate('fixture-token', tenant, { trend: true }), error => error.status === 401);
});
