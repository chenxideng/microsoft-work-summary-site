import { createHash } from 'node:crypto';

const readStatuses = new Set(['available', 'no_data']);
const fail = (message, status = 502) => Object.assign(new Error(message), { status, code: 'invalid_azure_aggregate' });
const total = values => {
  const observed = values.filter(value => value != null);
  if (!observed.length) return null;
  const value = observed.reduce((sum, item) => sum + item, 0);
  if (!Number.isFinite(value)) throw fail('Azure observations overflowed the scope total.');
  return value;
};
async function bounded(items, limit, read) {
  const results = new Array(items.length);
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { results[index] = await read(items[index]); }
      catch (error) { failed = true; throw error; }
    }
  }));
  return results;
}
function failure(error, logger, scope) {
  if (!Number.isInteger(error.status) || error.status === 401) throw error;
  logger.warn('Azure aggregate member read failed', { scope, status: error.status, code: error.code });
  return { status: error.status === 403 ? 'forbidden' : error.status === 429 ? 'throttled' : 'unavailable',
    message: error.message, code: error.code };
}
function amounts(sources) {
  const currencies = new Map();
  for (const source of sources.filter(source => readStatuses.has(source?.status))) {
    for (const amount of source.amounts || []) {
      if (!currencies.has(amount.currency)) currencies.set(amount.currency, []);
      currencies.get(amount.currency).push(amount);
    }
  }
  return [...currencies].sort(([a], [b]) => a.localeCompare(b)).map(([currency, entries]) => {
    const dates = new Map();
    for (const entry of entries) for (const day of entry.daily) {
      if (!dates.has(day.date)) dates.set(day.date, []);
      dates.get(day.date).push(day.amount);
    }
    return { currency, amount: total(entries.map(entry => entry.amount)),
      daily: [...dates].sort(([a], [b]) => a.localeCompare(b)).map(([date, values]) => ({ date, amount: total(values) })) };
  });
}

export async function readAzureAggregate(reader, token, tenantId, { subscription, trend, period, at }, specs, logger) {
  const listed = await reader.subscriptions(token);
  const unique = new Map();
  for (const item of listed) {
    if (typeof item.tenantId !== 'string' || typeof item.subscriptionId !== 'string') {
      throw fail('Azure subscription inventory did not identify its tenant. No tenant total was inferred.');
    }
    const key = item.subscriptionId.toLowerCase(), previous = unique.get(key);
    if (previous && previous.tenantId.toLowerCase() !== item.tenantId.toLowerCase()) {
      throw fail('Azure returned conflicting subscription ownership.');
    }
    unique.set(key, item);
  }
  const visible = [...unique.values()].filter(item => item.tenantId.toLowerCase() === tenantId.toLowerCase());
  if (subscription && !visible.some(item => item.subscriptionId.toLowerCase() === subscription.toLowerCase())) {
    throw fail('The subscription is not visible in the signed-in tenant.', 403);
  }
  const selected = subscription ? visible.filter(item => item.subscriptionId.toLowerCase() === subscription.toLowerCase()) : visible;
  if (selected.length > 50) throw fail('This interactive total supports up to 50 subscriptions. Select one subscription to narrow the read.', 413);
  const inventories = await bounded(selected, 4, async item => {
    try { return { ...item, status: 'available', resources: await reader.resources(token, item.subscriptionId) }; }
    catch (error) { return { ...item, ...failure(error, logger, item.subscriptionId), resources: null }; }
  });
  const targets = new Map();
  for (const inventory of inventories) for (const resource of inventory.resources || []) {
    targets.set(resource.id.toLowerCase(), { ...resource, subscriptionId: inventory.subscriptionId });
  }
  if (targets.size > 100) throw fail('This interactive total supports up to 100 current AI resources. Select one subscription or resource to narrow the read.', 413);
  const members = await bounded([...targets.values()], 2, async resource => {
    try {
      const data = trend
        ? await reader.trend(token, resource.subscriptionId, resource.id, 'PT1M', 30, period.minutes === 1440 ? '24h' : '1h')
        : await reader.dashboard(token, resource.subscriptionId, resource.id, period.days);
      if (data.period.from !== period.from || data.period.to !== period.to || data.period.interval !== period.interval) {
        throw fail('Resource observations did not share the requested time window.');
      }
      if (data.sources.some(source => source.code === 'azure_401')) {
        throw fail('Azure access expired. Sign in again.', 401);
      }
      return { ...resource, status: 'available', data };
    } catch (error) { return { ...resource, ...failure(error, logger, resource.id), data: null }; }
  });
  const inventoryComplete = inventories.every(item => item.resources !== null);
  const scopeId = subscription ? `/subscriptions/${subscription}` : `/tenants/${tenantId}`;
  const membership = createHash('sha256').update(JSON.stringify([
    scopeId.toLowerCase(), [...targets.keys()].sort(),
    inventories.filter(item => item.resources === null).map(item => item.subscriptionId.toLowerCase()).sort()
  ])).digest('hex');
  const nativeSource = (member, id) => member.data?.sources.find(source => source.id === id);
  const issues = id => members.flatMap(member => {
    const source = nativeSource(member, id);
    return readStatuses.has(source?.status) ? [] : [{
      resourceId: member.id, resourceName: member.name, subscriptionId: member.subscriptionId,
      status: source?.status || (id.startsWith('foundry') && member.data ? 'unsupported' : member.status),
      message: source?.message || member.message || 'This resource did not expose this source.'
    }];
  });
  const coverage = id => {
    const readableResources = members.filter(member => readStatuses.has(nativeSource(member, id)?.status)).length;
    return { expectedResources: members.length, readableResources, inventoryComplete,
      complete: inventoryComplete && readableResources === members.length };
  };
  const projectMetadata = id => {
    if (!id.startsWith('foundry')) return {};
    const sources = members.map(member => nativeSource(member, id)).filter(Boolean);
    const inventoryComplete = inventories.every(item => item.resources !== null)
      && sources.every(source => source.projectCoverage?.inventoryComplete);
    const evidence = new Map(sources.flatMap(source => source.evidenceScopes || []).map(item => [item.id.toLowerCase(), item]));
    return {
      telemetryKind: 'foundry-project', evidenceScopes: [...evidence.values()],
      membership: createHash('sha256').update(JSON.stringify([membership,
        sources.map(source => [source.scope.toLowerCase(), source.membership]).sort(([a], [b]) => a.localeCompare(b))])).digest('hex'),
      projectCoverage: { expectedProjects: inventoryComplete ? sources.reduce((sum, source) => sum + source.projectCoverage.expectedProjects, 0) : null,
        readableProjects: sources.reduce((sum, source) => sum + source.projectCoverage.readableProjects, 0),
        inventoryComplete, complete: inventoryComplete && sources.length > 0 && sources.every(source => source.projectCoverage.complete) },
    };
  };
  const base = (id, provider, extra = {}) => ({ id, provider, operation: 'Sum independently read current AI resources; no currency conversion or billing resampling',
    scope: scopeId, period, queriedAt: at.toISOString(), membership, coverage: coverage(id), issues: issues(id), ...projectMetadata(id), ...extra });
  const missingStatus = id => {
    const statuses = members.map(member => nativeSource(member, id)?.status || (id.startsWith('foundry') && member.data ? 'unsupported' : member.status));
    return ['forbidden', 'throttled', 'unavailable', 'unsupported'].find(status => statuses.includes(status)) || 'no_data';
  };
  const count = trend ? period.minutes : period.days, step = trend ? 60000 : 86400000;
  const start = Date.parse(period.from);
  const metrics = specs.map(([id, label, metricName, aggregation]) => {
    const available = members.map(member => nativeSource(member, id)).filter(source => readStatuses.has(source?.status));
    const units = new Set(available.map(source => source.unit));
    if (aggregation !== 'Total') return base(id, 'Azure Monitor', { label, metricName, aggregation,
      status: 'unsupported', value: null, samples: [], daily: [], coverage: { ...coverage(id), complete: false },
      message: 'Rates and average latency are not additive. Select one resource to inspect its native average; no tenant-wide ratio or percentile was invented.' });
    if (units.size > 1 || (available.length && [...units].some(unit => typeof unit !== 'string' || !unit))) {
      return base(id, 'Azure Monitor', { label, metricName, aggregation, status: 'unavailable',
        value: null, samples: [], daily: [], code: 'incompatible_units',
        coverage: { ...coverage(id), complete: false }, message: 'Metric units differ or were not supplied. These values cannot be added.' });
    }
    const points = Array.from({ length: count }, (_, i) => {
      const time = new Date(start + i * step).toISOString();
      const values = available.map(source => (trend ? source.samples : source.daily)?.[i]?.value);
      return { ...(trend ? { time } : { date: time.slice(0, 10) }), value: total(values),
        reportingResources: values.filter(value => value != null).length };
    });
    const observed = points.filter(point => point.value !== null);
    const complete = inventoryComplete && members.length > 0
      && points.every(point => point.reportingResources === members.length);
    return base(id, 'Azure Monitor', { label, metricName, aggregation, unit: [...units][0] || null,
      status: observed.length ? 'available' : available.length ? 'no_data' : missingStatus(id),
      value: total(points.map(point => point.value)), [trend ? 'samples' : 'daily']: points,
      observedPoints: observed.length, ...(trend ? { observedMinutes: observed.length } : { observedDays: observed.length }),
      latestObservation: observed.at(-1)?.[trend ? 'time' : 'date'] || null,
      coverage: { ...coverage(id), complete },
      message: id.startsWith('foundry')
        ? 'Foundry project native Token observations only. Pair input/output within each project before summing. Never add these to Account Token counters; direct model traffic outside projects is not included. Missing observations remain gaps.'
        : 'Sum of known resource bucket totals in the same time window. A partially reported bucket is a known subtotal, not a complete tenant total. Null is not zero; service calls are not tokens.' });
  });
  const costSources = members.map(member => nativeSource(member, 'cost'));
  const costAmounts = amounts(costSources);
  const costPeriod = { ...period, from: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)).toISOString(),
    to: at.toISOString(), days: at.getUTCDate(), interval: 'P1D', currentDayPartial: true };
  const cost = base('cost', 'Azure Cost Management', { period: costPeriod, amounts: costAmounts,
    status: costAmounts.length ? 'available' : costSources.some(source => readStatuses.has(source?.status)) ? 'no_data' : missingStatus('cost'),
    message: 'Month-to-date pre-tax costs of currently discovered AI resources only, grouped by native currency. Not the full Azure tenant invoice; deleted resources and other service types are excluded.' });
  const billingRows = members.flatMap(member => {
    const source = nativeSource(member, 'billingUsage');
    return readStatuses.has(source?.status) ? (source.rows || []).map(row => ({ ...row,
      resourceId: member.id, resourceName: member.name, subscriptionId: member.subscriptionId })) : [];
  }).sort((a, b) => b.date.localeCompare(a.date) || a.resourceId.localeCompare(b.resourceId));
  const billing = base('billingUsage', 'Azure Consumption', { rows: billingRows,
    status: billingRows.length ? 'available' : members.some(member => readStatuses.has(nativeSource(member, 'billingUsage')?.status)) ? 'no_data' : missingStatus('billingUsage'),
    message: 'Exact-resource metered records with resource/subscription provenance. Native units and currencies remain distinct; no invented minute-level cost or token data.' });
  const deployments = members.flatMap(member => (member.data?.deployments || []).map(deployment => ({
    ...deployment, resourceId: member.id, resourceName: member.name, subscriptionId: member.subscriptionId
  })));
  const scope = {
    level: subscription ? 'subscription' : 'tenant', id: scopeId, tenantId, subscriptionId: subscription || null,
    inventoryComplete, subscriptionCount: selected.length, resourceCount: members.length,
    readableResources: members.filter(member => member.data !== null).length, membership,
    subscriptions: inventories.map(item => {
      const resources = members.filter(member => member.subscriptionId.toLowerCase() === item.subscriptionId.toLowerCase());
      const sources = resources.map(member => nativeSource(member, 'cost'));
      return { subscriptionId: item.subscriptionId, name: item.name, state: item.state,
        status: item.status, message: item.message, resourceCount: item.resources === null ? null : new Set(item.resources.map(resource => resource.id.toLowerCase())).size,
        readableResources: resources.filter(member => member.data !== null).length,
        amounts: amounts(sources), costComplete: item.resources !== null && sources.every(source => readStatuses.has(source?.status)) };
    }),
    resources: members.map(({ data, ...member }) => member)
  };
  const result = { mode: trend ? 'azure-trend' : 'azure-live', tenantId, scope, period, queriedAt: at.toISOString(),
    identityScope: 'Only subscriptions belonging to the signed-in tenant and current AI resources visible to the delegated account',
    message: 'Current AIServices/OpenAI inventory only, not all Azure services or the full tenant invoice. Partial access and missing observations are not zero.',
    sources: trend ? metrics : [
      base('inventory', 'Azure Resource Manager', { status: members.some(member => readStatuses.has(nativeSource(member, 'inventory')?.status)) ? 'available' : missingStatus('inventory') }),
      ...metrics, cost, billing,
      base('attribution', 'Application Insights / Log Analytics / APIM', { status: 'not_connected',
        message: 'No app/department/customer attribution or savings estimate is inferred from scope totals.' })
    ] };
  if (trend) return result;
  const tokenMembers = members.filter(member => ['input', 'output'].every(id => {
    const source = nativeSource(member, id);
    return readStatuses.has(source?.status) && source.unit === 'Count';
  }));
  const tokenTrend = Array.from({ length: count }, (_, i) => {
    const values = tokenMembers.map(member => member.data.tokenTrend[i]?.value);
    return { date: new Date(start + i * step).toISOString().slice(0, 10), value: total(values),
      reportingResources: values.filter(value => value != null).length };
  });
  return { ...result, deployments, tokenTrend,
    overview: { observedTokens: total(tokenTrend.map(point => point.value)),
      tokenCoverageDays: tokenTrend.filter(point => point.value !== null).length,
      tokenPeriodComplete: inventoryComplete && members.length > 0 && tokenMembers.length === members.length
        && tokenMembers.every(member => member.data.overview.tokenPeriodComplete),
      healthScore: null, growthPercent: null, estimatedSavings: null },
    health: { score: null, status: 'insufficient_data', message: 'No tenant-wide health score is inferred from resource counters.' },
    recommendations: [] };
}
