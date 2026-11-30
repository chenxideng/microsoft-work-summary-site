import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { createAzureReader, minutePeriod, parseMinuteMetric, parseTrendMetric, trendPeriod } from '../azure-data.js';
import { hashPortalPassword } from '../portal-auth.js';

const subscription = '22222222-2222-4222-8222-222222222222';
const tenant = '11111111-1111-4111-8111-111111111111';
const clientId = '33333333-3333-4333-8333-333333333333';
const resource = `/subscriptions/${subscription}/resourceGroups/fixture/providers/Microsoft.CognitiveServices/accounts/minute`;
const now = new Date('2026-11-09T03:00:42.500Z');
const quiet = { warn() {}, error() {} };
const json = (body, status = 200) => new Response(JSON.stringify(body),
  { status, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' } });
const definitions = [
  ['ProcessedPromptTokens', 'Total'], ['GeneratedTokens', 'Total'], ['AzureOpenAIRequests', 'Total'],
  ['TotalCalls', 'Total'], ['TotalErrors', 'Total'], ['SuccessRate', 'Average'],
  ['AzureOpenAIContextTokensCacheMatchRate', 'Average'], ['AzureOpenAITTLTInMS', 'Average']
].map(([name, aggregation]) => ({ name: { value: name }, unit: 'Count', supportedAggregationTypes: [aggregation],
  metricAvailabilities: [{ timeGrain: 'PT1M' }, { timeGrain: 'P1D' }] }));
const metricBody = (name = 'TotalCalls', aggregation = 'Total') => ({
  interval: 'PT1M', timespan: `${minutePeriod(now).from}/${minutePeriod(now).to}`,
  value: [{ name: { value: name }, unit: 'Count', timeseries: [{ data: [
    { timeStamp: '2026-11-09T02:59:00Z', [aggregation.toLowerCase()]: 7 },
    { timeStamp: '2026-11-09T02:00:00Z', [aggregation.toLowerCase()]: 0 },
    { timeStamp: '2026-11-09T02:01:00Z', [aggregation.toLowerCase()]: null }
  ] }] }]
});
function fixture({ allMetrics = false, resourceStatus = 200, definitionStatus = 200,
  metricStatuses = {}, transform = body => body, grain = 'PT1M', grains = [grain], empty = false } = {}) {
  const requests = [];
  let active = 0, maximumActive = 0;
  const fetcher = async (target, init) => {
    const url = new URL(target); requests.push(url);
    assert.equal(url.origin, 'https://management.azure.com');
    assert.equal(init.redirect, 'error');
    if (url.pathname === '/subscriptions') return json({ value: [{ subscriptionId: subscription, tenantId: tenant, displayName: 'Fixture subscription', state: 'Enabled' }] });
    if (url.pathname === `/subscriptions/${subscription}/providers/Microsoft.CognitiveServices/accounts`) return json({
      value: [{ id: resource, kind: 'AIServices', name: 'minute', location: 'eastus' }]
    });
    if (url.pathname === resource) return json({ id: resource, kind: 'AIServices', name: 'minute', location: 'eastus' }, resourceStatus);
    if (url.pathname.endsWith('/metricDefinitions')) {
      if (definitionStatus !== 200) return json({}, definitionStatus);
      if (!url.searchParams.has('page')) return json({ value: [], nextLink: `${url.href}&page=2` });
      return json({ value: definitions.filter(item => allMetrics || ['TotalCalls', 'TotalErrors', 'SuccessRate'].includes(item.name.value))
        .map(item => ({ ...item, metricAvailabilities: grains.map(timeGrain => ({ timeGrain })) })) });
    }
    if (url.pathname.endsWith('/metrics')) {
      active++; maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      const name = url.searchParams.get('metricnames'), aggregation = url.searchParams.get('aggregation');
      const body = metricBody(name, aggregation);
      body.interval = url.searchParams.get('interval');
      body.timespan = url.searchParams.get('timespan');
      const step = { PT1M: 60000, PT1H: 3600000, P1D: 86400000 }[body.interval];
      const [from, to] = body.timespan.split('/').map(Date.parse);
      body.value[0].timeseries[0].data = [
        { timeStamp: new Date(body.interval === 'P1D' ? Math.floor(to / step) * step : to - step).toISOString(), [aggregation.toLowerCase()]: 7 },
        { timeStamp: new Date(from).toISOString(), [aggregation.toLowerCase()]: 0 },
        { timeStamp: new Date(from + step).toISOString(), [aggregation.toLowerCase()]: null }
      ];
      if (empty) body.value[0].timeseries = [];
      return json(transform(body), metricStatuses[name] || 200);
    }
    throw new Error('Unexpected fixture endpoint.');
  };
  return { requests, fetcher, maximumActive: () => maximumActive };
}
const reader = options => createAzureReader({ ...options, clock: () => now, logger: quiet });

test('native periods use completed 60 minutes or 24 hours and inclusive partial UTC calendar days', () => {
  assert.deepEqual(trendPeriod('PT1M', 30, now), minutePeriod(now));
  assert.deepEqual(trendPeriod('PT1H', 30, now), {
    from: '2026-11-08T03:00:00.000Z', to: '2026-11-09T03:00:00.000Z', hours: 24,
    interval: 'PT1H', timezone: 'UTC', endExclusive: true, currentHourPartial: false
  });
  for (const days of [7, 30, 60]) {
    const period = trendPeriod('P1D', days, now);
    assert.equal(period.currentDayPartial, true);
    assert.equal(period.endExclusive, false);
    assert.equal(period.to, '2026-11-09T03:00:42.000Z');
    assert.equal((Math.floor(now.getTime() / 86400000) * 86400000 - Date.parse(period.from)) / 86400000, days - 1);
  }
  assert.throws(() => trendPeriod('PT5M', 30, now), error => error.status === 400);
  assert.throws(() => trendPeriod('__proto__', 30, now), error => error.status === 400);
  assert.throws(() => trendPeriod(['PT1M'], 30, now), error => error.status === 400);
  assert.throws(() => trendPeriod('P1D', 14, now), error => error.status === 400);
});

test('rolling hour/day windows retain native one-minute granularity and exactly 60 or 1440 completed slots', async () => {
  for (const [window, count] of [['1h', 60], ['24h', 1440]]) {
    const period = trendPeriod('PT1M', 30, now, window);
    assert.equal(period.interval, 'PT1M');
    assert.equal(period.minutes, count);
    assert.equal(period.endExclusive, true);
    assert.equal(period.currentMinutePartial, false);
    assert.equal(period.to, '2026-11-09T03:00:00.000Z');
    assert.equal(Date.parse(period.to) - Date.parse(period.from), count * 60000);
    const options = fixture({ transform: body => {
      const start = Date.parse(body.timespan.split('/')[0]);
      const field = body.value[0].name.value === 'SuccessRate' ? 'average' : 'total';
      body.value[0].timeseries[0].data = Array.from({ length: count }, (_, i) => ({
        timeStamp: new Date(start + i * 60000).toISOString(), [field]: 1
      }));
      return body;
    } });
    const result = await reader(options).trend('fixture', subscription, resource, 'PT1M', 30, window);
    const calls = result.sources.find(source => source.id === 'calls');
    assert.equal(calls.samples.length, count);
    assert.equal(calls.observedPoints, count);
    assert.equal(calls.value, count);
    assert.equal(result.sources.find(source => source.id === 'success').value, 1);
    calls.samples.forEach((point, i) => assert.equal(Date.parse(point.time), Date.parse(period.from) + i * 60000));
    for (const url of options.requests.filter(item => item.pathname.endsWith('/metrics'))) {
      assert.equal(url.searchParams.get('interval'), 'PT1M');
      assert.equal(url.searchParams.get('AutoAdjustTimegrain'), 'false');
      assert.equal(url.searchParams.get('timespan'), `${period.from}/${period.to}`);
    }
  }
  for (const window of ['2h', '48h', '', ['1h'], '__proto__']) {
    assert.throws(() => trendPeriod('PT1M', 30, now, window), error => error.status === 400);
  }
  assert.throws(() => trendPeriod('P1D', 30, now, '24h'), error => error.status === 400);
  assert.throws(() => parseTrendMetric(metricBody(), definitions[3], 'Total', {
    ...minutePeriod(now), minutes: 61
  }), /Invalid native metric window/);
});

test('native parser preserves aligned hourly/daily null gaps, zero and strict requested grain', () => {
  for (const [interval, count, step] of [['PT1H', 24, 3600000], ['P1D', 7, 86400000]]) {
    const period = trendPeriod(interval, 7, now);
    const body = metricBody();
    body.interval = interval; body.timespan = `${period.from}/${period.to}`;
    body.value[0].timeseries[0].data = [
      { timeStamp: period.from, total: 0 },
      { timeStamp: new Date(Date.parse(period.from) + (count - 1) * step).toISOString(), total: 7 }
    ];
    const parsed = parseTrendMetric(body, definitions[3], 'Total', period);
    assert.equal(parsed.samples.length, count);
    assert.equal(parsed.samples[0].value, 0);
    assert.equal(parsed.samples[1].value, null);
    assert.equal(parsed.samples.at(-1).value, 7);
    assert.equal(parsed.observedPoints, 2);
    assert.equal(parsed.value, 7);
    assert.equal(parsed.observedMinutes, undefined);
    for (const mutate of [
      data => { data.interval = 'PT1M'; },
      data => { data.value[0].timeseries[0].data[0].timeStamp = new Date(Date.parse(period.from) + 60000).toISOString(); },
      data => { data.value[0].timeseries[0].data[0].timeStamp = new Date(Date.parse(period.to) + step).toISOString(); },
      data => { data.value[0].timeseries[0].data.push({ timeStamp: 'bad', total: null }); },
      data => { data.value[0].timeseries[0].data[0].average = 1; }
    ]) {
      const invalid = structuredClone(body); mutate(invalid);
      assert.throws(() => parseTrendMetric(invalid, definitions[3], 'Total', period), /Azure/);
    }
    assert.throws(() => parseMinuteMetric(body, definitions[3], 'Total', period), /one-minute/);
  }
});

test('native reader requests all three advertised grains without auto-adjustment; legacy minute stays compatible', async () => {
  for (const [interval, count] of [['PT1M', 60], ['PT1H', 24], ['P1D', 7]]) {
    const options = fixture({ grains: ['PT1M', 'PT1H', 'P1D'] });
    const data = await reader(options).trend('fixture', subscription, resource, interval, 7);
    assert.equal(data.mode, 'azure-trend');
    assert.equal(data.period.interval, interval);
    const calls = data.sources.find(source => source.id === 'calls');
    assert.equal(calls.samples.length, count);
    assert.equal(calls.samples[0].value, 0);
    assert.equal(calls.observedPoints, 2);
    assert.equal(calls.observationLagSeconds, interval === 'P1D' ? null : 42);
    for (const query of options.requests.filter(url => url.pathname.endsWith('/metrics'))) {
      assert.equal(query.searchParams.get('interval'), interval);
      assert.equal(query.searchParams.get('AutoAdjustTimegrain'), 'false');
      assert.equal(query.searchParams.get('timespan'), `${data.period.from}/${data.period.to}`);
    }
    const zeros = await reader(fixture({ grains: [interval], transform: body => {
      body.value[0].timeseries[0].data.forEach(point => { if (point.total != null) point.total = 0; if (point.average != null) point.average = 0; });
      return body;
    } })).trend('fixture', subscription, resource, interval, 7);
    assert.equal(zeros.sources.find(source => source.id === 'calls').status, 'available');
    assert.equal(zeros.sources.find(source => source.id === 'calls').value, 0);
  }
  const { minute } = reader(fixture());
  const legacy = await minute('fixture', subscription, resource);
  assert.equal(legacy.mode, 'azure-minute');
  assert.equal(legacy.sources.find(source => source.id === 'calls').observedMinutes, 2);
});

test('minute window and parser retain exactly 60 completed UTC buckets, null gaps and real zero', () => {
  const period = minutePeriod(now);
  assert.equal(period.from, '2026-11-09T02:00:00.000Z');
  assert.equal(period.to, '2026-11-09T03:00:00.000Z');
  assert.equal(period.endExclusive, true);
  const parsed = parseMinuteMetric(metricBody(), definitions[3], 'Total', period);
  assert.equal(parsed.samples.length, 60);
  assert.equal(parsed.samples[0].value, 0);
  assert.equal(parsed.samples[1].value, null);
  assert.equal(parsed.samples[58].value, null);
  assert.equal(parsed.samples[59].value, 7);
  assert.equal(parsed.value, 7);
  assert.equal(parsed.observedMinutes, 2);
  assert.equal(parsed.latestObservation, '2026-11-09T02:59:00.000Z');
  assert.equal(parseMinuteMetric(metricBody('SuccessRate', 'Average'), definitions[5], 'Average', period).value, 3.5);
});

test('minute parser rejects altered interval, scope series, aggregation, timestamps and malformed values including null points', () => {
  for (const mutate of [
    body => { body.interval = 'P1D'; },
    body => { delete body.interval; },
    body => { body.timespan = '2026-11-09T01:00:00Z/2026-11-09T02:00:00Z'; },
    body => { body.value[0].name.value = 'Wrong'; },
    body => { body.value[0].unit = 'Bytes'; },
    body => { body.value[0].errorCode = 'Failure'; },
    body => { body.value[0].timeseries.push(body.value[0].timeseries[0]); },
    body => { body.value[0].timeseries[0].metadatavalues = [{ name: { value: 'Model' }, value: 'fixture' }]; },
    body => { body.value[0].timeseries[0].data = {}; },
    body => { body.value[0].timeseries[0].data[0].timeStamp = '2026-11-09T03:00:00Z'; },
    body => { body.value[0].timeseries[0].data[0].timeStamp = '2026-11-09T01:59:00Z'; },
    body => { body.value[0].timeseries[0].data[2].timeStamp = 'not-a-time'; },
    body => { body.value[0].timeseries[0].data[0].timeStamp = '2026-11-09T02:59:30Z'; },
    body => { body.value[0].timeseries[0].data[0].timeStamp = '2026-11-09T02:59:00+00:00'; },
    body => { body.value[0].timeseries[0].data.push(body.value[0].timeseries[0].data[0]); },
    body => { body.value[0].timeseries[0].data[0].average = 5; },
    body => { body.value[0].timeseries[0].data[0].total = -1; },
    body => { body.value[0].timeseries[0].data[0].total = '7'; },
    body => { body.value[0].timeseries[0].data[0].total = Infinity; }
  ]) {
    const body = metricBody(); mutate(body);
    assert.throws(() => parseMinuteMetric(body, definitions[3], 'Total', minutePeriod(now)), /Azure/);
  }
});

test('minute reader uses real PT1M queries and paginated definitions without reading daily billing, inventory or Fabric', async () => {
  const options = fixture();
  const data = await reader(options).minute('fixture', subscription, resource);
  assert.equal(data.mode, 'azure-minute');
  assert.equal(data.sources.find(source => source.id === 'input').status, 'unsupported');
  assert.equal(data.sources.find(source => source.id === 'calls').value, 7);
  assert.equal(data.sources.find(source => source.id === 'calls').observationLagSeconds, 42);
  assert.equal(data.sources.find(source => source.id === 'success').aggregation, 'Average');
  assert.equal(data.sources.find(source => source.id === 'calls').observedMinutes, 2);
  assert.ok(data.sources.every(source => source.scope === resource && source.period.interval === 'PT1M'));
  const queries = options.requests.filter(url => url.pathname.endsWith('/metrics'));
  assert.equal(queries.length, 3);
  for (const query of queries) {
    assert.equal(query.searchParams.get('interval'), 'PT1M');
    assert.equal(query.searchParams.get('AutoAdjustTimegrain'), 'false');
    assert.equal(query.searchParams.get('ValidateDimensions'), 'true');
    assert.equal(query.searchParams.get('timespan'), `${data.period.from}/${data.period.to}`);
    assert.equal(query.searchParams.has('$filter'), false);
  }
  assert.equal(options.requests.length, 6);
});

test('minute requests are bounded to four and independent forbidden, throttled, empty and unsupported states stay explicit', async () => {
  const options = fixture({ allMetrics: true, metricStatuses: { TotalErrors: 403, SuccessRate: 429 } });
  const data = await reader(options).minute('fixture', subscription, resource);
  assert.equal(options.maximumActive(), 4);
  assert.equal(data.sources.find(source => source.id === 'errors').status, 'forbidden');
  assert.equal(data.sources.find(source => source.id === 'success').status, 'throttled');
  assert.equal(data.sources.find(source => source.id === 'calls').status, 'available');
  const empty = await reader(fixture({ empty: true })).minute('fixture', subscription, resource);
  assert.equal(empty.sources.find(source => source.id === 'calls').status, 'no_data');
  assert.equal(empty.sources.find(source => source.id === 'calls').samples.length, 60);
  assert.ok(empty.sources.find(source => source.id === 'calls').samples.every(point => point.value === null));
  const unsupported = fixture({ grain: 'P1D' });
  assert.ok((await reader(unsupported).minute('fixture', subscription, resource)).sources
    .filter(source => source.metricName).every(source => source.status === 'unsupported'));
  assert.equal(unsupported.requests.length, 3);
});

test('minute sources report definition/network/shape failures and resource access denial prevents any further reads', async () => {
  const forbidden = fixture({ resourceStatus: 403 });
  await assert.rejects(reader(forbidden).minute('fixture', subscription, resource), error => error.status === 403);
  assert.equal(forbidden.requests.length, 1);
  const denied = await reader(fixture({ definitionStatus: 403 })).minute('fixture', subscription, resource);
  assert.ok(denied.sources.every(source => source.status === 'forbidden'));
  const malformed = await reader(fixture({ transform: body => ({ ...body, interval: 'P1D' }) })).minute('fixture', subscription, resource);
  assert.equal(malformed.sources.find(source => source.id === 'calls').status, 'unavailable');
  const options = fixture();
  const network = await reader({ fetcher: (url, init) => url.includes('/metrics?')
    ? Promise.reject(new Error('private upstream text')) : options.fetcher(url, init) }).minute('fixture', subscription, resource);
  const calls = network.sources.find(source => source.id === 'calls');
  assert.equal(calls.status, 'unavailable');
  assert.equal(calls.code, 'azure_network');
  assert.ok(!calls.message.includes('private upstream'));
});

test('minute and native trend APIs enforce delegated sessions, exact filters and actual resource access', async () => {
  const env = { AZURE_PORTAL_CLIENT_ID: clientId, AZURE_PORTAL_ORIGIN: 'http://localhost',
    AZURE_PORTAL_PRIVATE_KEY_PATH: 'fixture-only', AZURE_PORTAL_CERTIFICATE_PATH: 'fixture-only' };
  let nonce;
  const options = fixture({ grains: ['PT1M', 'PT1H', 'P1D'] });
  const app = createApp({ env, logger: quiet, now: () => now, azureReader: reader(options), azureAuthOptions: {
    clock: () => now.getTime(), signAssertion: async () => 'fixture-only',
    verifyIdToken: async () => ({ tid: tenant, oid: '44444444-4444-4444-8444-444444444444', name: 'Fixture', nonce,
      aud: clientId, iss: `https://login.microsoftonline.com/${tenant}/v2.0`, exp: now.getTime() / 1000 + 3600 }),
    fetcher: async () => json({ access_token: 'fixture-only', expires_in: 3600, id_token: 'fixture-only', scope: 'user_impersonation' })
  } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const route = `/api/azure/minute?${new URLSearchParams({ subscription, resource })}`;
  const trendRoute = `/api/azure/trend?${new URLSearchParams({ subscription, resource, interval: 'PT1H', days: '7' })}`;
  const cookies = response => response.headers.getSetCookie().filter(value => !value.includes('Max-Age=0')).map(value => value.split(';')[0]).join('; ');
  try {
    assert.equal((await fetch(base + route, { headers: { Authorization: 'Bearer fixture-forged' } })).status, 401);
    assert.equal((await fetch(base + trendRoute)).status, 401);
    assert.equal((await fetch(`${base}/api/azure/aggregate`)).status, 401);
    assert.equal((await fetch(`${base}/api/azure/aggregate-trend`)).status, 401);
    assert.equal(options.requests.length, 0);
    const login = await fetch(`${base}/api/azure/login?tenant=${tenant}`, { redirect: 'manual' });
    const location = new URL(login.headers.get('location')); nonce = location.searchParams.get('nonce');
    const callback = await fetch(`${base}/api/azure/callback?code=fixture&state=${location.searchParams.get('state')}`,
      { headers: { Cookie: cookies(login) }, redirect: 'manual' });
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get('location'), '/live/');
    const headers = { Cookie: cookies(callback) };
    for (const endpoint of ['aggregate', 'aggregate-trend']) {
      for (const query of ['tenant=other', 'role=admin', 'resource=other', 'subscription=bad', 'days=14',
        'days=7&days=30', 'subscription[]=bad', 'days[x]=7',
        ...(endpoint === 'aggregate' ? ['window=1h'] : ['interval=PT1M', 'window=bad', 'window=1h&window=24h'])]) {
        assert.equal((await fetch(`${base}/api/azure/${endpoint}?${query}`, { headers })).status, 400, `${endpoint}?${query}`);
      }
    }
    for (const query of ['', `subscription=${subscription}`, `subscription=${subscription}&resource=bad`,
      `subscription=${tenant}&resource=${encodeURIComponent(resource)}`]) {
      assert.equal((await fetch(`${base}/api/azure/minute?${query}`, { headers })).status, 400);
    }
    for (const suffix of [`&subscription=${subscription}`, `&resource=${encodeURIComponent(resource)}`, '&days=7',
      '&interval=P1D', '&tenant=other', '&admin=true', '&subscription[]=bad', '&resource[x]=bad']) {
      assert.equal((await fetch(base + route + suffix, { headers })).status, 400);
    }
    assert.equal(options.requests.length, 0);
    const response = await fetch(base + route, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.tenantId, tenant);
    assert.equal(body.resource.id, resource);
    const beforeInvalid = options.requests.length;
    for (const query of [
      new URLSearchParams({ subscription, resource }),
      new URLSearchParams({ subscription, resource, interval: 'PT5M' }),
      new URLSearchParams({ subscription, resource, interval: 'P1D', days: '14' }),
      new URLSearchParams({ subscription, resource, interval: 'PT1M', window: '48h' }),
      new URLSearchParams({ subscription, resource, interval: 'PT1H', window: '1h' }),
      new URLSearchParams({ subscription: tenant, resource, interval: 'P1D' })
    ]) assert.equal((await fetch(`${base}/api/azure/trend?${query}`, { headers })).status, 400);
    for (const suffix of ['&interval=P1D', '&days=30', '&admin=true', '&interval[]=PT1M', '&resource[x]=bad']) {
      assert.equal((await fetch(base + trendRoute + suffix, { headers })).status, 400);
    }
    assert.equal(options.requests.length, beforeInvalid);
    const nativeResponse = await fetch(base + trendRoute, { headers });
    assert.equal(nativeResponse.status, 200);
    assert.equal(nativeResponse.headers.get('cache-control'), 'no-store');
    const native = await nativeResponse.json();
    assert.equal(native.tenantId, tenant);
    assert.equal(native.mode, 'azure-trend');
    assert.equal(native.period.hours, 24);
    assert.equal(native.sources.find(source => source.id === 'calls').samples.length, 24);
    const minuteWindowRoute = `/api/azure/trend?${new URLSearchParams({
      subscription, resource, interval: 'PT1M', window: '24h'
    })}`;
    const beforeWindowFilters = options.requests.length;
    for (const suffix of ['&window=1h', '&window[]=24h', '&window[x]=1h']) {
      assert.equal((await fetch(base + minuteWindowRoute + suffix, { headers })).status, 400);
    }
    assert.equal(options.requests.length, beforeWindowFilters);
    const minuteWindow = await fetch(base + minuteWindowRoute, { headers });
    assert.equal(minuteWindow.status, 200);
    const dayOfMinutes = await minuteWindow.json();
    assert.equal(dayOfMinutes.period.interval, 'PT1M');
    assert.equal(dayOfMinutes.period.minutes, 1440);
    assert.equal(dayOfMinutes.sources.find(source => source.id === 'calls').samples.length, 1440);
    const aggregateTrend = await fetch(`${base}/api/azure/aggregate-trend?window=24h`, { headers });
    assert.equal(aggregateTrend.status, 200);
    assert.equal(aggregateTrend.headers.get('cache-control'), 'no-store');
    const aggregated = await aggregateTrend.json();
    assert.equal(aggregated.scope.level, 'tenant');
    assert.equal(aggregated.tenantId, tenant);
    assert.equal(aggregated.scope.resourceCount, 1);
    assert.equal(aggregated.sources.find(source => source.id === 'calls').samples.length, 1440);
    const beforeForeign = options.requests.length;
    assert.equal((await fetch(`${base}/api/azure/aggregate?subscription=${clientId}`, { headers })).status, 403);
    assert.equal(options.requests.length, beforeForeign + 1);
    await fetch(`${base}/api/azure/logout`, { method: 'POST', headers: { ...headers, Origin: env.AZURE_PORTAL_ORIGIN } });
    assert.equal((await fetch(base + route, { headers })).status, 401);
    assert.equal((await fetch(base + trendRoute, { headers })).status, 401);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('private portal gate rejects anonymous and forged minute reads before any Azure request', async () => {
  let reads = 0;
  const server = createApp({ env: { PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'fixture',
    PORTAL_LOGIN_PASSWORD_HASH: await hashPortalPassword('fixture-only-password') }, logger: quiet,
    azureReader: { minute: async () => { reads++; return {}; } } }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    for (const endpoint of ['minute', 'trend', 'aggregate', 'aggregate-trend']) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/azure/${endpoint}?${new URLSearchParams({ subscription, resource, interval: 'P1D' })}`,
        { headers: { Cookie: 'aict-session=forged; aict-portal-session=forged' } });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('x-portal-login-required'), '1');
    }
    assert.equal(reads, 0);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
