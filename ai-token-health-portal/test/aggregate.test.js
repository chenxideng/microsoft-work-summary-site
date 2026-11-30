import test from 'node:test';
import assert from 'node:assert/strict';
import { readAzureAggregate } from '../azure-aggregate.js';
import { createAzureReader, monitoringPeriod, trendPeriod } from '../azure-data.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const otherTenant = '99999999-9999-4999-8999-999999999999';
const subscriptions = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const foreign = '44444444-4444-4444-8444-444444444444';
const at = new Date('2026-11-16T03:00:42Z');
const specs = [['calls', 'All calls', 'TotalCalls', 'Total'], ['success', 'Success rate', 'SuccessRate', 'Average']];
const quiet = { warn() {}, error() {} };
const resource = (subscription, name) => ({ id: `/subscriptions/${subscription}/resourceGroups/fixture/providers/Microsoft.CognitiveServices/accounts/${name}`,
  name, kind: 'AIServices', location: 'eastasia', subscriptionId: subscription });
const resources = [resource(subscriptions[0], 'one'), resource(subscriptions[0], 'two'), resource(subscriptions[1], 'three')];
function fixture(period, trend, { deniedSubscription, deniedResource, missing = true, mixedUnit = false } = {}) {
  const reads = [], calls = [];
  let running = 0, maximum = 0;
  const directory = subscriptions.map(subscriptionId => ({ subscriptionId, tenantId: tenant, name: subscriptionId, state: 'Enabled' }));
  const read = async (token, subscription, id) => {
    calls.push(id); maximum = Math.max(maximum, ++running);
    await new Promise(resolve => setTimeout(resolve, 1));
    running--;
    if (id === deniedResource) throw Object.assign(new Error('Fixture resource access denied.'), { status: 403 });
    const index = resources.findIndex(item => item.id === id), factor = [1, 2, 4][index];
    const count = trend ? period.minutes : period.days;
    const points = Array.from({ length: count }, (_, i) => ({
      ...(trend ? { time: new Date(Date.parse(period.from) + i * 60000).toISOString() }
        : { date: new Date(Date.parse(period.from) + i * 86400000).toISOString().slice(0, 10) }),
      value: missing && index === 1 && i === 1 ? null : factor
    }));
    const currency = index === 2 ? 'USD' : 'HKD', amount = [10, -2, 5][index];
    return { period, resource: resources[index], tokenTrend: trend ? [] : points.map(point => ({ ...point, value: point.value === null ? null : point.value * 2 })),
      deployments: [{ name: 'same-deployment', model: 'fixture' }],
      overview: { tokenPeriodComplete: points.every(point => point.value !== null) },
      sources: [
        { id: 'calls', status: 'available', aggregation: 'Total', metricName: 'TotalCalls', unit: mixedUnit && index === 1 ? 'Bytes' : 'Count',
          [trend ? 'samples' : 'daily']: points },
        { id: 'success', status: 'available', aggregation: 'Average', unit: 'Percent', value: [99, 50, 80][index] },
        { id: 'inventory', status: 'available' },
        { id: 'input', status: 'available', unit: 'Count' }, { id: 'output', status: 'available', unit: 'Count' },
        { id: 'cost', status: 'available', amounts: [{ currency, amount, daily: [{ date: '2026-11-16', amount }] }] },
        { id: 'billingUsage', status: 'available', rows: [{ date: '2026-11-16', meter: 'Calls', unit: 'Calls', quantity: factor,
          tokenQuantity: null, cost: amount, currency }] }
      ] };
  };
  const reader = {
    subscriptions: async () => [...directory, directory[0], { subscriptionId: foreign, tenantId: otherTenant }],
    resources: async (token, subscription) => {
      reads.push(subscription);
      if (subscription === deniedSubscription) throw Object.assign(new Error('Fixture inventory denied.'), { status: 403 });
      return [...resources.filter(item => item.subscriptionId === subscription), ...resources.filter(item => item.subscriptionId === subscription).slice(0, 1)];
    },
    trend: read, dashboard: read
  };
  return { reader, reads, calls, directory, maximum: () => maximum };
}
const aggregate = (options = {}, config = {}) => {
  const trend = options.trend !== false, period = trend ? trendPeriod('PT1M', 7, at, options.window) : monitoringPeriod(7, at);
  const mocked = fixture(period, trend, config);
  return { ...mocked, result: readAzureAggregate(mocked.reader, 'fixture', tenant, { trend, period, at, subscription: options.subscription }, specs, quiet) };
};

test('tenant minute totals deduplicate all visible member resources and preserve per-bucket coverage, gaps and units', async () => {
  for (const [window, count] of [['1h', 60], ['24h', 1440]]) {
    const fixture = aggregate({ window }), result = await fixture.result;
    assert.equal(result.scope.level, 'tenant');
    assert.equal(result.scope.subscriptionCount, 2);
    assert.equal(result.scope.resourceCount, 3);
    assert.equal(fixture.reads.includes(foreign), false);
    assert.equal(new Set(fixture.calls).size, 3);
    assert.ok(fixture.maximum() <= 2);
    const calls = result.sources.find(source => source.id === 'calls');
    assert.equal(calls.samples.length, count);
    assert.equal(calls.samples[0].value, 7);
    assert.equal(calls.samples[1].value, 5);
    assert.equal(calls.samples[1].reportingResources, 2);
    assert.equal(calls.value, count * 7 - 2);
    assert.equal(calls.coverage.complete, false);
    assert.equal(calls.coverage.expectedResources, 3);
    const success = result.sources.find(source => source.id === 'success');
    assert.equal(success.status, 'unsupported');
    assert.equal(success.value, null);
    assert.match(success.message, /not additive/);
  }
});

test('subscription view is isolated, while daily totals preserve refunds, currency, deployment and billing provenance', async () => {
  const scoped = aggregate({ subscription: subscriptions[1], trend: false }, { missing: false });
  const selected = await scoped.result;
  assert.equal(selected.scope.level, 'subscription');
  assert.deepEqual(scoped.reads, [subscriptions[1]]);
  assert.deepEqual(scoped.calls, [resources[2].id]);
  assert.equal(selected.sources.find(source => source.id === 'calls').value, 28);
  const fixture = aggregate({ trend: false }, { missing: false }), result = await fixture.result;
  assert.equal(result.overview.observedTokens, 98);
  assert.equal(result.overview.tokenPeriodComplete, true);
  assert.deepEqual(result.sources.find(source => source.id === 'cost').amounts.map(({ currency, amount }) => ({ currency, amount })),
    [{ currency: 'HKD', amount: 8 }, { currency: 'USD', amount: 5 }]);
  assert.equal(result.deployments.length, 3);
  assert.equal(new Set(result.deployments.map(item => `${item.resourceId}/${item.name}`)).size, 3);
  const rows = result.sources.find(source => source.id === 'billingUsage').rows;
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => row.resourceId && row.subscriptionId && row.tokenQuantity === null));
});

test('discovery and resource denial never become zero or a complete tenant total', async () => {
  const fixture = aggregate({}, { deniedSubscription: subscriptions[1], deniedResource: resources[1].id });
  const result = await fixture.result, calls = result.sources.find(source => source.id === 'calls');
  assert.equal(result.scope.inventoryComplete, false);
  assert.equal(result.scope.subscriptions[1].resourceCount, null);
  assert.equal(result.scope.subscriptions[1].status, 'forbidden');
  assert.equal(calls.samples[0].value, 1);
  assert.equal(calls.coverage.complete, false);
  assert.equal(calls.coverage.readableResources, 1);
  assert.match(calls.issues[0].message, /denied/);
  assert.equal(result.scope.readableResources, 1);
  const incompatible = await aggregate({}, { mixedUnit: true }).result;
  assert.equal(incompatible.sources.find(source => source.id === 'calls').value, null);
  assert.equal(incompatible.sources.find(source => source.id === 'calls').code, 'incompatible_units');
});

test('foreign subscriptions and uncertain tenant inventory are rejected before resource data is read', async () => {
  const fixture = aggregate({ subscription: foreign });
  await assert.rejects(fixture.result, error => error.status === 403);
  assert.equal(fixture.reads.length, 0);
  const period = trendPeriod('PT1M', 7, at);
  await assert.rejects(readAzureAggregate({ subscriptions: async () => [{ subscriptionId: subscriptions[0] }] },
    'fixture', tenant, { period, at, trend: true }, specs, quiet), /did not identify its tenant/);
  await assert.rejects(readAzureAggregate({ subscriptions: async () => Array.from({ length: 51 }, (_, i) => ({
    tenantId: tenant, subscriptionId: `22222222-2222-4222-8222-${String(i).padStart(12, '0')}` })) },
    'fixture', tenant, { period, at, trend: true }, specs, quiet), error => error.status === 413);
});

test('real zero, no observations, incompatible token units and expired access stay distinct', async () => {
  const period = trendPeriod('PT1M', 7, at), mocked = fixture(period, true, { missing: false });
  const original = mocked.reader.trend;
  mocked.reader.trend = async (...args) => {
    const data = await original(...args);
    data.sources.find(source => source.id === 'calls').samples.forEach(point => { point.value = 0; });
    return data;
  };
  const run = () => readAzureAggregate(mocked.reader, 'fixture', tenant, { trend: true, period, at }, specs, quiet);
  const zero = (await run()).sources.find(source => source.id === 'calls');
  assert.equal(zero.value, 0); assert.equal(zero.observedPoints, 60); assert.equal(zero.coverage.complete, true);
  mocked.reader.trend = async (...args) => {
    const data = await original(...args);
    data.sources.find(source => source.id === 'calls').samples.forEach(point => { point.value = null; });
    return data;
  };
  const missing = (await run()).sources.find(source => source.id === 'calls');
  assert.equal(missing.value, null); assert.equal(missing.status, 'no_data'); assert.equal(missing.coverage.complete, false);
  mocked.reader.trend = async () => { throw Object.assign(new Error('Fixture expired access.'), { status: 401 }); };
  await assert.rejects(run(), error => error.status === 401);
  const dailyPeriod = monitoringPeriod(7, at), daily = fixture(dailyPeriod, false, { missing: false });
  const read = daily.reader.dashboard;
  daily.reader.dashboard = async (...args) => {
    const data = await read(...args);
    data.sources.find(source => source.id === 'input').unit = 'Bytes';
    return data;
  };
  const tokens = await readAzureAggregate(daily.reader, 'fixture', tenant, { trend: false, period: dailyPeriod, at }, specs, quiet);
  assert.equal(tokens.overview.observedTokens, null);
  assert.equal(tokens.overview.tokenPeriodComplete, false);
});

test('actual reader aggregation freezes the native minute boundary across resources', async () => {
  let clocks = 0;
  const bounds = new Set(), targets = resources.slice(0, 2);
  const fetcher = async address => {
    const url = new URL(address);
    let body;
    if (url.pathname === '/subscriptions') body = { value: [{ subscriptionId: subscriptions[0], tenantId: tenant }] };
    else if (url.pathname.endsWith('/providers/Microsoft.CognitiveServices/accounts')) body = { value: targets };
    else if (url.pathname.endsWith('/metricDefinitions')) body = { value: [{ name: { value: 'TotalCalls' }, unit: 'Count',
      supportedAggregationTypes: ['Total'], metricAvailabilities: [{ timeGrain: 'PT1M' }] }] };
    else if (url.pathname.endsWith('/metrics')) {
      const span = url.searchParams.get('timespan'); bounds.add(span);
      const from = Date.parse(span.split('/')[0]);
      body = { interval: 'PT1M', timespan: span, value: [{ name: { value: 'TotalCalls' }, unit: 'Count',
        timeseries: [{ data: Array.from({ length: 60 }, (_, i) => ({ timeStamp: new Date(from + i * 60000).toISOString(), total: 1 })) }] }] };
    } else body = targets.find(item => item.id === url.pathname);
    assert.ok(body, url.href);
    return new Response(JSON.stringify(body));
  };
  const reader = createAzureReader({ fetcher, logger: quiet, clock: () => new Date(Date.parse('2026-11-16T03:00:59.999Z') + clocks++ * 60000) });
  const result = await reader.aggregate('fixture', tenant, { trend: true });
  assert.equal(clocks, 1);
  assert.equal(bounds.size, 1);
  assert.equal(result.period.to, '2026-11-16T03:00:00.000Z');
  assert.equal(result.sources.find(source => source.id === 'calls').value, 120);
});
