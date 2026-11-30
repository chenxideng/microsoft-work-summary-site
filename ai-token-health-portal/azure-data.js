const armOrigin = 'https://management.azure.com';
const accountVersion = '2024-10-01';
const error = (message, status = 502, code = 'invalid_azure_data') => Object.assign(new Error(message), { status, code });
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const specs = [
  ['input', 'Input tokens', 'ProcessedPromptTokens', 'Total'],
  ['output', 'Output tokens', 'GeneratedTokens', 'Total'],
  ['requests', 'Azure OpenAI requests', 'AzureOpenAIRequests', 'Total'],
  ['calls', 'All service calls (not tokens)', 'TotalCalls', 'Total'],
  ['errors', 'All service errors', 'TotalErrors', 'Total'],
  ['success', 'All service success rate', 'SuccessRate', 'Average'],
  ['cache', 'Context token cache match rate', 'AzureOpenAIContextTokensCacheMatchRate', 'Average'],
  ['latency', 'Mean time to last token (ms)', 'AzureOpenAITTLTInMS', 'Average']
];
const foundryProjectVersion = '2025-06-01';
const projectAwareAccountVersion = '2025-06-01';

export function validateSubscription(value) {
  if (typeof value !== 'string' || !guid.test(value)) throw error('Select a valid subscription ID.', 400, 'invalid_subscription');
  return value;
}

export function validateResource(value, subscription) {
  validateSubscription(subscription);
  if (typeof value !== 'string' || value.length > 800 || !new RegExp(
    `^/subscriptions/${subscription}/resourceGroups/[a-z0-9_.()-]+/providers/Microsoft\\.CognitiveServices/accounts/[a-z0-9_-]+$`, 'i'
  ).test(value)) throw error('Select a Foundry resource within the selected subscription.', 400, 'invalid_resource');
  return value;
}

export function monitoringPeriod(days, now) {
  if (![7, 30, 60].includes(days)) throw error('The monitoring period must be 7, 30 or 60 days.', 400, 'invalid_period');
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: start.toISOString(), to: now.toISOString(), days, interval: 'P1D', timezone: 'UTC', currentDayPartial: true };
}

export function minutePeriod(now) {
  const to = Math.floor(now.getTime() / 60000) * 60000;
  return { from: new Date(to - 3600000).toISOString(), to: new Date(to).toISOString(),
    minutes: 60, interval: 'PT1M', timezone: 'UTC', endExclusive: true, currentMinutePartial: false };
}

const metricGrains = { PT1M: 60000, PT1H: 3600000, P1D: 86400000 };

export function trendPeriod(interval, days, now, window = '1h') {
  if (typeof interval !== 'string' || !Object.hasOwn(metricGrains, interval)) throw error('Select PT1M, PT1H or P1D.', 400, 'invalid_interval');
  if (![7, 30, 60].includes(days)) throw error('The monitoring period must be 7, 30 or 60 days.', 400, 'invalid_period');
  if (!['1h', '24h'].includes(window) || (interval !== 'PT1M' && window !== '1h')) {
    throw error('Select a 1h or 24h window for one-minute observations.', 400, 'invalid_window');
  }
  if (interval === 'PT1M') {
    const period = minutePeriod(now);
    return window === '1h' ? period : { ...period, minutes: 1440,
      from: new Date(Date.parse(period.to) - 86400000).toISOString() };
  }
  if (interval === 'P1D') return { ...monitoringPeriod(days, new Date(Math.floor(now.getTime() / 1000) * 1000)), endExclusive: false };
  const to = Math.floor(now.getTime() / metricGrains.PT1H) * metricGrains.PT1H;
  return { from: new Date(to - 24 * metricGrains.PT1H).toISOString(), to: new Date(to).toISOString(),
    hours: 24, interval, timezone: 'UTC', endExclusive: true, currentHourPartial: false };
}

export function parseTrendMetric(body, definition, aggregation, period) {
  const start = Date.parse(period.from), end = Date.parse(period.to);
  const step = Object.hasOwn(metricGrains, period.interval) ? metricGrains[period.interval] : null;
  const daily = period.interval === 'P1D';
  const count = daily ? period.days : period.interval === 'PT1H' ? 24 : period.minutes;
  if (!step || !Number.isFinite(start) || !Number.isFinite(end) || start % step || end <= start
    || (period.interval === 'PT1M' && ![60, 1440].includes(count))
    || (daily ? ![7, 30, 60].includes(count) || Math.floor(end / step) * step !== start + (count - 1) * step
      : end % step || end - start !== count * step)
    || !['Total', 'Average'].includes(aggregation)) throw error('Invalid native metric window or aggregation.');
  const item = body?.value?.[0], field = aggregation.toLowerCase();
  if (!body || body.interval !== period.interval || !Array.isArray(body.value) || body.value.length !== 1
    || item?.name?.value !== definition.name.value || (item.errorCode && item.errorCode !== 'Success')
    || (item.unit !== undefined && item.unit !== definition.unit)
    || !Array.isArray(item.timeseries) || item.timeseries.length > 1) {
    throw error('Azure did not return the requested resource-wide native metric interval.');
  }
  if (body.timespan !== undefined) {
    const bounds = typeof body.timespan === 'string' ? body.timespan.split('/') : [];
    if (bounds.length !== 2 || Date.parse(bounds[0]) !== start || Date.parse(bounds[1]) !== end) {
      throw error('Azure returned an unexpected native metric time window.');
    }
  }
  const values = new Map(), series = item.timeseries[0];
  if (series && (!Array.isArray(series.data) || (series.metadatavalues !== undefined
    && (!Array.isArray(series.metadatavalues) || series.metadatavalues.length)))) {
    throw error('Azure returned a dimensioned or invalid native metric time series.');
  }
  for (const point of series?.data || []) {
    if (!point || typeof point !== 'object') throw error('Azure returned an invalid native metric observation.');
    const time = Date.parse(point.timeStamp);
    if (typeof point.timeStamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?Z$/.test(point.timeStamp)
      || !Number.isFinite(time) || time % step || time < start || (daily ? time > end : time >= end)
      || new Date(time).toISOString() !== point.timeStamp.replace(/(?<!\.000)Z$/, '.000Z')) {
      throw error('Azure returned an invalid, off-grain or out-of-window native metric timestamp.');
    }
    if (values.has(time)) throw error('Azure returned duplicate native metric observations.');
    if (['total', 'average', 'minimum', 'maximum', 'count'].some(key => key !== field && point[key] != null)) {
      throw error('Azure returned an unexpected native metric aggregation.');
    }
    const value = point[field] ?? null;
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      throw error('Azure returned an invalid native metric observation.');
    }
    values.set(time, value);
  }
  const samples = Array.from({ length: count }, (_, i) => {
    const time = start + i * step;
    return { time: new Date(time).toISOString(), value: values.get(time) ?? null };
  });
  const observed = samples.filter(point => point.value !== null);
  const value = observed.length ? observed.reduce((sum, point) => sum + point.value, 0)
    / (aggregation === 'Average' ? observed.length : 1) : null;
  if (value !== null && !Number.isFinite(value)) throw error('Azure native metric observations overflowed the aggregate.');
  return { samples, observedPoints: observed.length, ...(period.interval === 'PT1M' ? { observedMinutes: observed.length } : {}),
    latestObservation: observed.at(-1)?.time || null, value };
}

export function parseMinuteMetric(body, definition, aggregation, period) {
  if (period.interval !== 'PT1M') throw error('Invalid one-minute observation interval.');
  return parseTrendMetric(body, definition, aggregation, period);
}

export function parseMetric(body, definition, aggregation, period) {
  if (!Array.isArray(body.value) || body.value.length !== 1) throw error('Azure returned an invalid metric response.');
  const item = body.value[0];
  if (item.name?.value !== definition.name.value || (item.errorCode && item.errorCode !== 'Success') || !Array.isArray(item.timeseries)) throw error('Azure returned an unexpected or failed metric.');
  const values = new Map();
  const times = [];
  const field = aggregation.toLowerCase();
  for (const series of item.timeseries) {
    if (!Array.isArray(series.data)) throw error('Azure returned an invalid metric time series.');
    for (const point of series.data) {
      const value = point[field];
      if (value === null || value === undefined) continue;
      const time = Date.parse(point.timeStamp);
      if (!Number.isFinite(time) || typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw error('Azure returned an invalid metric observation.');
      if (time < Date.parse(period.from) || time > Date.parse(period.to)) throw error('Azure returned an out-of-period metric observation.');
      const date = new Date(time).toISOString().slice(0, 10);
      const prior = values.get(date) || { sum: 0, count: 0 };
      prior.sum += value; prior.count++;
      values.set(date, prior);
      times.push(time);
    }
  }
  // This query deliberately uses the resource-wide, dimension-aggregated series.
  if (aggregation === 'Average' && item.timeseries.length > 1) throw error('A resource-wide average cannot be reconstructed from multiple dimension series.');
  const daily = Array.from({ length: period.days }, (_, i) => {
    const date = new Date(Date.parse(period.from) + i * 86400000).toISOString().slice(0, 10);
    const observed = values.get(date);
    return { date, value: observed ? aggregation === 'Total' ? observed.sum : observed.sum / observed.count : null };
  });
  const observed = daily.filter(d => d.value !== null);
  const value = observed.length ? aggregation === 'Total'
    ? observed.reduce((sum, d) => sum + d.value, 0)
    : observed.reduce((sum, d) => sum + d.value, 0) / observed.length : null;
  return { value, daily, observedDays: observed.length, latestObservation: times.length ? new Date(Math.max(...times)).toISOString() : null };
}

export function parseCosts(pages) {
  const amounts = new Map();
  for (const page of pages) {
    const { columns, rows } = page.properties || {};
    if (!Array.isArray(columns) || !Array.isArray(rows)) throw error('Cost Management returned an invalid dataset.');
    const amountIndex = columns.findIndex(c => ['PreTaxCost', 'Cost'].includes(c.name));
    const dateIndex = columns.findIndex(c => c.name === 'UsageDate');
    const currencyIndex = columns.findIndex(c => c.name === 'Currency');
    if (amountIndex < 0 || dateIndex < 0 || currencyIndex < 0) throw error('Cost Management did not return cost, usage date and currency.');
    for (const row of rows) {
      const amount = row[amountIndex], currency = row[currencyIndex], rawDate = String(row[dateIndex]);
      const date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
      if (typeof amount !== 'number' || !Number.isFinite(amount) || !/^[A-Z]{3}$/.test(currency)
        || !/^\d{8}$/.test(rawDate) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
        throw error('Cost Management returned an invalid billing observation.');
      }
      const entry = amounts.get(currency) || { currency, amount: 0, daily: [] };
      entry.amount += amount; entry.daily.push({ date, amount });
      amounts.set(currency, entry);
    }
  }
  return [...amounts.values()];
}

export function parseUsageDetails(pages, resourceId, period) {
  const rows = [], seen = new Set();
  for (const page of pages) {
    if (!Array.isArray(page.value)) throw error('Consumption usage details returned an invalid dataset.');
    for (const item of page.value) {
      const p = item.properties;
      if (typeof p?.resourceId !== 'string' || p.resourceId.toLowerCase() !== resourceId.toLowerCase()) continue;
      const date = p.date?.slice(0, 10);
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
        || new Date(date).toISOString().slice(0, 10) !== date) throw error('Invalid metered usage date.');
      if (date < period.from.slice(0, 10) || date > period.to.slice(0, 10)) continue;
      if (typeof item.id !== 'string' || !item.id || seen.has(item.id)) throw error('Missing or duplicate consumption usage record.');
      seen.add(item.id);
      const cost = p.costInBillingCurrency ?? p.cost ?? p.pretaxCost;
      const currency = p.billingCurrency ?? p.currency;
      const meter = p.meterDetails?.meterName || p.meterName;
      if (typeof p.quantity !== 'number' || !Number.isFinite(p.quantity)
        || typeof cost !== 'number' || !Number.isFinite(cost) || !/^[A-Z]{3}$/.test(currency || '')
        || typeof meter !== 'string' || !meter) throw error('Invalid metered usage quantity or billing amount.');
      // Only a token unit explicitly written in the meter label is convertible.
      const unit = /(?:^|\s)(1[KM]) Tokens$/i.exec(meter)?.[1]?.toUpperCase();
      const tokenQuantity = unit ? p.quantity * (unit === '1M' ? 1000000 : 1000) : null;
      if (tokenQuantity !== null && !Number.isFinite(tokenQuantity)) throw error('Invalid metered token quantity.');
      rows.push({ date, meter, category: p.meterDetails?.meterCategory || p.meterCategory || null,
        quantity: p.quantity, unit: p.unitOfMeasure || p.meterDetails?.unitOfMeasure || null,
        tokenQuantity, tokenUnitSource: unit ? `Explicit meter label: ${unit} Tokens` : null, cost, currency });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.meter.localeCompare(b.meter));
}

export function createAzureReader({ fetcher = fetch, clock = () => new Date(), logger = console } = {}) {
  const request = async (token, target, init = {}) => {
    const url = new URL(target, armOrigin);
    if (url.origin !== armOrigin || url.username || url.password || url.hash) throw error('Azure continuation URL is not trusted.');
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await fetcher(url.href, {
          ...init, signal: AbortSignal.timeout(25000), redirect: 'error',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers }
        });
      } catch {
        throw error('Azure could not be reached or the read timed out.', 502, 'azure_network');
      }
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 2) break;
      const seconds = Number(response.headers.get('retry-after'));
      await new Promise(resolve => setTimeout(resolve, Math.min(Number.isFinite(seconds) ? Math.max(seconds, 0) * 1000 : 500 * 2 ** attempt, 3000)));
    }
    if (!response.ok) {
      logger.warn('Azure delegated read rejected', { status: response.status, path: url.pathname.split('/providers/').pop() });
      const status = [401, 403, 404, 429].includes(response.status) ? response.status : 502;
      throw error(response.status === 403 ? 'Azure RBAC or Cost Management permissions do not allow this read.'
        : response.status === 401 ? 'Azure access expired or requires fresh consent. Sign in again.'
        : response.status === 404 ? 'This resource or data source is not available.'
        : response.status === 429 ? 'Azure is throttling this data source. Retry later.'
        : 'Azure did not complete this data read.', status, `azure_${response.status}`);
    }
    try {
      const body = await response.json();
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw error('Invalid Azure response shape.');
      return body;
    }
    catch { throw error('Azure returned an invalid JSON response.'); }
  };
  const pages = async (token, target, init = {}) => {
    const result = [];
    const visited = new Set();
    const original = new URL(target, armOrigin).pathname.toLowerCase();
    let next = target;
    while (next) {
      const url = new URL(next, armOrigin);
      if (visited.has(url.href) || visited.size >= 100 || url.pathname.toLowerCase() !== original) throw error('Azure pagination exceeded its safe scope or limit.');
      visited.add(url.href);
      const body = await request(token, url.href, init);
      result.push(body);
      next = body.nextLink || body.properties?.nextLink || null;
      if (next !== null && typeof next !== 'string') throw error('Azure returned an invalid continuation URL.');
    }
    return result;
  };
  const list = async (token, target) => {
    const result = await pages(token, target);
    if (result.some(page => !Array.isArray(page.value))) throw error('Azure returned an invalid resource inventory.');
    const rows = result.flatMap(page => page.value);
    if (rows.length > 10000) throw error('Azure inventory exceeds the supported limit; narrow the scope.');
    return rows;
  };
  const source = (id, provider, operation, scope, period, extra = {}) => ({
    id, provider, operation, scope, period, queriedAt: clock().toISOString(), status: 'available', ...extra
  });
  const capture = async (provenance, fn) => {
    try { return { ...provenance, ...await fn() }; }
    catch (e) {
      if (!e.status) throw e;
      return { ...provenance, status: e.status === 403 ? 'forbidden' : e.status === 429 ? 'throttled' : 'unavailable',
        message: e.message, code: e.code, value: null, daily: [], latestObservation: null };
    }
  };
  const foundrySources = async (token, account, requestedPeriod) => {
    if (account.kind !== 'AIServices' || account.properties?.allowProjectManagement !== true) return [];
    const period = requestedPeriod.interval === 'P1D' ? { ...requestedPeriod,
      to: new Date(Math.floor(Date.parse(requestedPeriod.to) / 1000) * 1000).toISOString() } : requestedPeriod;
    const inventory = await capture(source('foundry-inventory', 'Microsoft Foundry',
      `projects GET (api-version=${foundryProjectVersion})`, account.id, period), async () => {
      const projects = await list(token, `${account.id}/projects?api-version=${foundryProjectVersion}`);
      if (projects.length > 20) throw error('This interactive view supports up to 20 Foundry projects per account; narrow the scope.', 413);
      const seen = new Set();
      for (const project of projects) {
        const prefix = `${account.id}/projects/`;
        if (typeof project.id !== 'string' || project.id.length > 1000 || !project.id.toLowerCase().startsWith(prefix.toLowerCase())
          || !/^[a-z0-9_.()-]+$/i.test(project.id.slice(prefix.length)) || seen.has(project.id.toLowerCase())) {
          throw error('Azure returned an invalid, duplicate or out-of-account Foundry project.');
        }
        seen.add(project.id.toLowerCase());
      }
      return { projects };
    });
    const members = [];
    for (let index = 0; index < (inventory.projects?.length || 0); index += 2) {
      members.push(...await Promise.all(inventory.projects.slice(index, index + 2).map(async project => {
        const definitions = await capture(source('foundry-definitions', 'Azure Monitor',
          'Project metricDefinitions GET (api-version=2018-01-01)', project.id, period), async () => ({
          definitions: await list(token, `${project.id}/providers/microsoft.insights/metricDefinitions?api-version=2018-01-01`),
        }));
        const sources = await Promise.all([['input', 'AgentInputTokens'], ['output', 'AgentOutputTokens']].map(async ([id, metricName]) => {
          const definition = definitions.definitions?.find(item => item.name?.value === metricName);
          const provenance = source(id, 'Microsoft Foundry / Azure Monitor',
            `${metricName}; Total; project metrics GET (api-version=2023-10-01); ${period.interval}`, project.id, period,
            { metricName, aggregation: 'Total', unit: definition?.unit || null, samples: [], value: null, latestObservation: null });
          if (definitions.status !== 'available') return { ...provenance, status: definitions.status,
            code: definitions.code, message: definitions.message };
          if (definition?.unit !== 'Count' || !definition.supportedAggregationTypes?.includes('Total')
            || !definition.metricAvailabilities?.some(item => item.timeGrain === period.interval)) {
            return { ...provenance, status: 'unsupported', message: 'This Foundry project does not expose the requested native Token metric and interval.' };
          }
          return capture(provenance, async () => {
            const query = new URLSearchParams({ 'api-version': '2023-10-01', metricnames: metricName,
              timespan: `${period.from}/${period.to}`, interval: period.interval, aggregation: 'Total',
              AutoAdjustTimegrain: 'false', ValidateDimensions: 'true' });
            const parsed = parseTrendMetric(await request(token,
              `${project.id}/providers/microsoft.insights/metrics?${query}`), definition, 'Total', period);
            return { ...parsed, status: parsed.observedPoints ? 'available' : 'no_data' };
          });
        }));
        return { id: project.id, name: project.name || project.id.split('/').at(-1), sources };
      })));
    }
    return foundryProjectSources({ scope: account.id, period, queriedAt: clock().toISOString(), projects: members, inventory });
  };
  const reader = {
    async aggregate(token, tenantId, { subscription, days = 30, window = '1h', trend = false } = {}) {
      validateSubscription(tenantId);
      if (subscription !== undefined) validateSubscription(subscription);
      const at = clock();
      const period = trend ? trendPeriod('PT1M', days, at, window) : monitoringPeriod(days, at);
      const snapshot = createAzureReader({ fetcher, clock: () => new Date(at), logger });
      return readAzureAggregate(snapshot, token, tenantId, { subscription, trend, period, at },
        [...(trend ? [tokenMetricSpec, ...specs] : specs), ...foundryMetricSpecs], logger);
    },
    async assertResourceAccess(token, subscription, resource) {
      validateResource(resource, subscription);
      const item = await request(token, `${resource}?api-version=${accountVersion}`);
      if (item.id?.toLowerCase() !== resource.toLowerCase() || !['AIServices', 'OpenAI'].includes(item.kind)) throw error('Select a supported AI resource.', 400);
    },
    async alertObservation(token, rule, period) {
      validateResource(rule.resource, rule.subscription);
      if (rule.metric === 'cost') {
        const now = clock();
        const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
        const amounts = parseCosts(await pages(token, `/subscriptions/${rule.subscription}/providers/Microsoft.CostManagement/query?api-version=2025-03-01`, {
          method: 'POST', body: JSON.stringify({ type: 'ActualCost', timeframe: 'Custom',
            timePeriod: { from, to: now.toISOString() },
            dataset: { granularity: 'Daily', aggregation: { totalCost: { name: 'PreTaxCost', function: 'Sum' } },
              filter: { dimensions: { name: 'ResourceId', operator: 'In', values: [rule.resource] } } } })
        }));
        return { amounts, latestObservation: amounts.flatMap(a => a.daily.map(d => d.date)).sort().at(-1) || null };
      }
      const start = Date.parse(period?.from), end = Date.parse(period?.to), step = 300000;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start % step || end % step
        || end <= start || end - start > 10 * 86400000) throw error('Invalid alert observation window.', 400);
      const names = { input: ['ProcessedPromptTokens'], output: ['GeneratedTokens'],
        tokens: ['ProcessedPromptTokens', 'GeneratedTokens'], requests: ['AzureOpenAIRequests'] }[rule.metric];
      if (!names) throw error('Unsupported alert metric.', 400);
      const definitions = await list(token, `${rule.resource}/providers/microsoft.insights/metricDefinitions?api-version=2018-01-01`);
      const series = [];
      for (const name of names) {
        const definition = definitions.find(d => d.name?.value === name);
        if (!definition?.supportedAggregationTypes?.includes('Total')) throw error('The selected resource does not support this alert metric.', 422);
        const query = new URLSearchParams({ 'api-version': '2023-10-01', metricnames: name,
          timespan: `${period.from}/${period.to}`, interval: 'PT5M', aggregation: 'Total', AutoAdjustTimegrain: 'false', ValidateDimensions: 'true' });
        const body = await request(token, `${rule.resource}/providers/microsoft.insights/metrics?${query}`);
        const item = body.value?.[0];
        if (body.interval !== 'PT5M' || body.value?.length !== 1 || item?.name?.value !== name
          || (item.errorCode && item.errorCode !== 'Success') || !Array.isArray(item.timeseries)
          || item.timeseries.length > 1) throw error('Azure did not return a resource-wide five-minute metric.');
        const values = new Map();
        for (const point of item.timeseries[0]?.data || []) {
          const time = Date.parse(point.timeStamp);
          if (!Number.isFinite(time) || time % step || time < start || time > end) throw error('Azure returned an invalid alert timestamp.');
          if (time === end) continue;
          if (values.has(time)) throw error('Azure returned duplicate alert observations.');
          if (point.total != null && (typeof point.total !== 'number' || !Number.isFinite(point.total) || point.total < 0)) throw error('Azure returned an invalid alert observation.');
          values.set(time, point.total ?? null);
        }
        series.push(values);
      }
      return { samples: Array.from({ length: (end - start) / step }, (_, i) => {
        const time = start + i * step;
        const values = series.map(s => s.get(time));
        return { time: new Date(time).toISOString(),
          value: values.every(v => v != null) ? values.reduce((sum, value) => sum + value, 0) : null };
      }) };
    },
    async tenants(token) {
      const rows = await list(token, '/tenants?api-version=2022-12-01');
      return rows.map(t => ({ tenantId: t.tenantId, name: t.displayName || t.defaultDomain || t.tenantId }));
    },
    async subscriptions(token) {
      const rows = await list(token, '/subscriptions?api-version=2022-12-01');
      return rows.map(s => ({ subscriptionId: s.subscriptionId, name: s.displayName, state: s.state, tenantId: s.tenantId }));
    },
    async resources(token, subscription) {
      validateSubscription(subscription);
      const rows = await list(token, `/subscriptions/${subscription}/providers/Microsoft.CognitiveServices/accounts?api-version=${accountVersion}`);
      return rows.filter(r => ['AIServices', 'OpenAI'].includes(r.kind)).map(r => ({
        id: validateResource(r.id, subscription), name: r.name, kind: r.kind, location: r.location,
        resourceGroup: r.id.split('/')[4],
        ...(typeof r.properties?.provisioningState === 'string' ? { provisioningState: r.properties.provisioningState } : {})
      }));
    },
    async minute(token, subscription, resourceId) {
      return { ...await reader.trend(token, subscription, resourceId, 'PT1M'), mode: 'azure-minute' };
    },
    async trend(token, subscription, resourceId, interval = 'PT1M', days = 30, window = '1h') {
      validateResource(resourceId, subscription);
      const period = trendPeriod(interval, days, clock(), window);
      const step = metricGrains[interval];
      const resource = await request(token, `${resourceId}?api-version=${projectAwareAccountVersion}`);
      if (resource.id?.toLowerCase() !== resourceId.toLowerCase() || !['AIServices', 'OpenAI'].includes(resource.kind)) {
        throw error('The selected resource is not a supported Foundry account.', 400);
      }
      const [definitions, projects] = await Promise.all([capture(source('definitions', 'Azure Monitor',
        'metricDefinitions GET (api-version=2018-01-01)', resourceId, period), async () => ({
        definitions: await list(token, `${resourceId}/providers/microsoft.insights/metricDefinitions?api-version=2018-01-01`)
      })), foundrySources(token, resource, period)]);
      const metrics = [];
      for (let i = 0; i < specs.length; i += 4) {
        metrics.push(...await Promise.all(specs.slice(i, i + 4).map(async ([id, label, name, aggregation]) => {
          const definition = definitions.definitions?.find(item => item?.name?.value === name);
          const provenance = source(id, 'Azure Monitor', `${name}; ${aggregation}; metrics GET (api-version=2023-10-01); ${interval}`,
            resourceId, period, { label, metricName: name, aggregation, unit: definition?.unit || null,
              value: null, samples: [], observedPoints: 0, ...(interval === 'PT1M' ? { observedMinutes: 0 } : {}),
              latestObservation: null, observationLagSeconds: null });
          if (definitions.status !== 'available') return { ...provenance, status: definitions.status,
            message: definitions.message, code: definitions.code };
          if (!definition || !Array.isArray(definition.supportedAggregationTypes)
            || !definition.supportedAggregationTypes.includes(aggregation) || !Array.isArray(definition.metricAvailabilities)
            || !definition.metricAvailabilities.some(item => item?.timeGrain === interval)) {
            return { ...provenance, status: 'unsupported',
              message: `This resource does not expose this metric with the required ${interval} grain and aggregation. Generic calls are not tokens.` };
          }
          return capture(provenance, async () => {
            const query = new URLSearchParams({ 'api-version': '2023-10-01', metricnames: name,
              timespan: `${period.from}/${period.to}`, interval, aggregation,
              AutoAdjustTimegrain: 'false', ValidateDimensions: 'true' });
            const parsed = parseTrendMetric(await request(token,
              `${resourceId}/providers/microsoft.insights/metrics?${query}`), definition, aggregation, period);
            return { ...parsed, status: parsed.observedPoints ? 'available' : 'no_data',
              observationLagSeconds: parsed.latestObservation
                && Date.parse(parsed.latestObservation) + step <= clock().getTime()
                ? Math.floor((clock().getTime() - Date.parse(parsed.latestObservation) - step) / 1000) : null,
              message: `${aggregation === 'Average' ? 'Unweighted mean of observed bucket averages; not a global p95 or weighted ratio.'
                : 'Sum of observed bucket totals.'} Missing buckets stay null, not zero. Azure Monitor ingestion may lag; latest observation is a bucket start, not ingestion time. Observation lag measures age since that bucket ended; a partial day has no completed-bucket age.` };
          });
        })));
      }
      const { definitions: rawDefinitions, ...definitionSource } = definitions;
      return { mode: 'azure-trend', queriedAt: clock().toISOString(), period,
        identityScope: 'Signed-in user Azure RBAC; one selected tenant/subscription/resource',
        resource: { id: resource.id, name: resource.name, kind: resource.kind, location: resource.location },
        message: `${interval === 'P1D' ? `${days} UTC calendar days; today is partial.`
          : interval === 'PT1H' ? 'Last 24 completed UTC hours only.' : `Last ${period.minutes} completed UTC minutes only.`} Azure Monitor ingestion may lag. Billing remains daily; no billing-to-telemetry conversion.`,
        sources: [{ ...definitionSource, supportedMetrics: (rawDefinitions || [])
          .filter(item => typeof item?.name?.value === 'string' && typeof item?.unit === 'string').map(item => ({
          name: item.name?.value, unit: item.unit
        })) }, totalTokenSource(metrics, period, clock().toISOString()), ...metrics, ...projects] };
    },
    async dashboard(token, subscription, resourceId, days = 30) {
      validateResource(resourceId, subscription);
      const period = monitoringPeriod(days, clock());
      const resource = await request(token, `${resourceId}?api-version=${projectAwareAccountVersion}`);
      if (resource.id?.toLowerCase() !== resourceId.toLowerCase() || !['AIServices', 'OpenAI'].includes(resource.kind)) throw error('The selected resource is not a supported Foundry account.', 400);
      const inventorySource = source('inventory', 'Azure Resource Manager', `accounts/deployments GET (api-version=${accountVersion})`, resourceId, period);
      const definitionSource = source('definitions', 'Azure Monitor', 'metricDefinitions GET (api-version=2018-01-01)', resourceId, period);
      const costNow = clock(), costFrom = new Date(Date.UTC(costNow.getUTCFullYear(), costNow.getUTCMonth(), 1));
      const costPeriod = { ...period, from: costFrom.toISOString(), to: costNow.toISOString(), days: costNow.getUTCDate() };
      const costSource = source('cost', 'Azure Cost Management', 'query POST (api-version=2025-03-01); ActualCost, PreTaxCost SUM, daily, ResourceId filter', resourceId, costPeriod,
        { costType: 'Actual billed pre-tax cost, subject to billing updates', currencyConversion: 'None; native billing currencies stay separate', latestObservation: null });
      const billingUsageSource = source('billingUsage', 'Azure Consumption', 'usageDetails GET (api-version=2024-08-01); exact resource ID; metered quantities, not Monitor tokens', resourceId, period);
      const [inventory, definitions, cost, billingUsage, projects] = await Promise.all([
        capture(inventorySource, async () => ({ deployments: (await list(token, `${resourceId}/deployments?api-version=${accountVersion}`)).map(d => ({
          name: d.name, model: d.properties?.model?.name || null, version: d.properties?.model?.version || null,
          format: d.properties?.model?.format || null, sku: d.sku?.name || null, state: d.properties?.provisioningState || null
        })) })),
        capture(definitionSource, async () => ({ definitions: await list(token, `${resourceId}/providers/microsoft.insights/metricDefinitions?api-version=2018-01-01`) })),
        capture(costSource, async () => {
          const body = { type: 'ActualCost', timeframe: 'Custom', timePeriod: { from: costPeriod.from, to: costPeriod.to },
            dataset: { granularity: 'Daily', aggregation: { totalCost: { name: 'PreTaxCost', function: 'Sum' } },
              filter: { dimensions: { name: 'ResourceId', operator: 'In', values: [resourceId] } } } };
          const amounts = parseCosts(await pages(token, `/subscriptions/${subscription}/providers/Microsoft.CostManagement/query?api-version=2025-03-01`, {
            method: 'POST', body: JSON.stringify(body)
          }));
          const dates = amounts.flatMap(a => a.daily.map(d => d.date)).sort();
          return { amounts, period: costPeriod, status: amounts.length ? 'available' : 'no_data',
            latestObservation: dates.at(-1) || null, message: 'Billing can lag usage. This resource-level cost is not allocated to individual models or apps.' };
        }),
        capture(billingUsageSource, async () => {
          const query = new URLSearchParams({ 'api-version': '2024-08-01', '$top': '1000',
            '$expand': 'properties/meterDetails',
            '$filter': `properties/usageStart ge '${period.from.slice(0, 10)}' and properties/usageEnd le '${period.to.slice(0, 10)}'` });
          const rows = parseUsageDetails(await pages(token,
            `/subscriptions/${subscription}/providers/Microsoft.Consumption/usageDetails?${query}`), resourceId, period);
          return { rows, status: rows.length ? 'available' : 'no_data',
            latestObservation: rows[0]?.date || null,
            message: 'Actual metered billing quantities. Token conversion uses only explicit 1K/1M Tokens meter labels. Not real-time Monitor tokens; input/cache/output meters stay separate. Billing may lag or include adjustments.' };
        }),
        foundrySources(token, resource, period),
      ]);
      const metrics = [];
      // Keep Azure Monitor fan-out bounded, including retry traffic.
      for (let i = 0; i < specs.length; i += 4) {
        metrics.push(...await Promise.all(specs.slice(i, i + 4).map(async ([id, label, name, aggregation]) => {
          const definition = definitions.definitions?.find(d => d.name?.value === name);
          const provenance = source(id, 'Azure Monitor', `${name}; ${aggregation}; metrics GET (api-version=2023-10-01)`, resourceId, period,
            { label, metricName: name, aggregation, unit: definition?.unit || null, value: null, daily: [], latestObservation: null });
          if (definitions.status !== 'available') return { ...provenance, status: definitions.status, message: definitions.message };
          if (!definition) return { ...provenance, status: 'unsupported', message: 'This metric is not exposed by the selected resource. Generic calls are not token counts.' };
          if (!definition.supportedAggregationTypes?.includes(aggregation)) return { ...provenance, status: 'unsupported', message: 'This resource does not support the required aggregation.' };
          return capture(provenance, async () => {
            const query = new URLSearchParams({ 'api-version': '2023-10-01', metricnames: name, timespan: `${period.from}/${period.to}`,
              interval: period.interval, aggregation, AutoAdjustTimegrain: 'false', ValidateDimensions: 'true' });
            const parsed = parseMetric(await request(token, `${resourceId}/providers/microsoft.insights/metrics?${query}`), definition, aggregation, period);
            return { ...parsed, status: parsed.value === null ? 'no_data' : 'available',
              message: aggregation === 'Average' ? 'Unweighted mean of observed daily averages; not a global p95 or token-weighted cache ratio.'
                : 'Sum of observed daily values. Missing observations remain gaps; today is partial.' };
          });
        })));
      }
      const input = metrics.find(m => m.id === 'input'), output = metrics.find(m => m.id === 'output');
      const tokenTrend = Array.from({ length: days }, (_, i) => ({
        date: new Date(Date.parse(period.from) + i * 86400000).toISOString().slice(0, 10),
        value: input.daily[i]?.value != null && output.daily[i]?.value != null ? input.daily[i].value + output.daily[i].value : null
      }));
      const complete = tokenTrend.every(d => d.value !== null);
      const knownTokens = tokenTrend.some(d => d.value !== null) ? tokenTrend.reduce((sum, d) => sum + (d.value ?? 0), 0) : null;
      return {
        mode: 'azure-live', identityScope: 'Signed-in user Azure RBAC; one selected tenant/subscription/resource', resource: {
          id: resource.id, name: resource.name, kind: resource.kind, location: resource.location,
          owner: resource.tags?.owner || resource.tags?.Owner || null, environment: resource.tags?.environment || resource.tags?.Environment || null
        }, period, queriedAt: clock().toISOString(), deployments: inventory.deployments || [], tokenTrend,
        overview: { observedTokens: knownTokens, tokenCoverageDays: tokenTrend.filter(d => d.value !== null).length, tokenPeriodComplete: complete,
          healthScore: null, growthPercent: null, estimatedSavings: null },
        health: { score: null, status: 'insufficient_data', message: 'A complete 0-100 score needs app ownership, budgets, peer/task baselines, request attribution and quality evidence. Resource metrics alone cannot supply these.' },
        attribution: { application: null, department: null, customer: null, businessOutcome: null,
          source: 'Not connected: Application Insights / Log Analytics / APIM enrichment', rawPromptsStored: false },
        recommendations: [
          ...(!input || input.status === 'unsupported' ? [{ category: 'Telemetry', action: 'Select an active Azure OpenAI / Foundry resource that exposes prompt and generated token metrics; service calls must not be treated as tokens.', sourceIds: ['definitions', 'input', 'output'] }] : []),
          ...(inventory.status === 'available' && !inventory.deployments.length ? [{ category: 'Inventory', action: 'No model deployments were returned for this account. Select the account hosting your active deployment.', sourceIds: ['inventory'] }] : []),
          { category: 'Attribution', action: 'Connect existing request-level telemetry and validated owner/environment/budget metadata before app ranking, health scoring or savings estimates.', sourceIds: ['attribution'] }
        ],
        sources: [inventory, { ...definitions, definitions: undefined, supportedMetrics: definitions.definitions?.map(d => ({ name: d.name?.value, unit: d.unit })) || [] },
          ...metrics, ...projects, cost, billingUsage, source('attribution', 'Application Insights / Log Analytics / APIM', 'Not configured; no queries or ingestion performed', resourceId, period,
            { status: 'not_connected', message: 'Application/department/customer attribution and task-quality baselines are unavailable.' })]
      };
    }
  };
  return reader;
}
import { readAzureAggregate } from './azure-aggregate.js';
import { tokenMetricSpec, totalTokenSource } from './token-consumption.js';
import { foundryMetricSpecs, foundryProjectSources } from './foundry-metrics.js';
