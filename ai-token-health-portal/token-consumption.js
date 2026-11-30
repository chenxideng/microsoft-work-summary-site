export const tokenMetricSpec = ['tokens', 'Total tokens (input + output)', 'ProcessedPromptTokens + GeneratedTokens', 'Total'];

export function totalTokenSource(sources, period, queriedAt) {
  const input = sources.find(item => item.id === 'input');
  const output = sources.find(item => item.id === 'output');
  const step = { PT1M: 60000, PT1H: 3600000, P1D: 86400000 }[period.interval];
  const start = Date.parse(period.from), end = Date.parse(period.to);
  const count = period.minutes ?? Math.ceil((end - start) / step);
  if (!step || !Number.isInteger(count) || count < 1 || count > 1440 || !Number.isFinite(start)) {
    throw new Error('Invalid period for input/output Token consumption.');
  }
  const paired = [input, output].every(item => item && ['available', 'no_data'].includes(item.status)
    && item.unit === 'Count' && item.aggregation === 'Total'
    && item.period.from === period.from && item.period.to === period.to && item.period.interval === period.interval)
    && input.scope === output.scope;
  const inputPoints = new Map((input?.samples || []).map(point => [point.time, point.value]));
  const outputPoints = new Map((output?.samples || []).map(point => [point.time, point.value]));
  const samples = Array.from({ length: count }, (_, index) => {
    const time = new Date(start + index * step).toISOString();
    const a = inputPoints.get(time), b = outputPoints.get(time);
    const valid = paired && typeof a === 'number' && typeof b === 'number'
      && Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0 && Number.isFinite(a + b);
    return { time, value: valid ? a + b : null };
  });
  const observed = samples.filter(point => point.value !== null);
  const value = observed.length ? observed.reduce((sum, point) => sum + point.value, 0) : null;
  if (value !== null && !Number.isFinite(value)) throw new Error('Token consumption overflowed the selected window total.');
  const status = paired ? observed.length ? 'available' : 'no_data'
    : ['forbidden', 'throttled', 'unavailable', 'unsupported'].find(value => [input, output].some(item => item?.status === value)) || 'unavailable';
  return {
    id: 'tokens', provider: 'Azure Monitor', label: tokenMetricSpec[1], metricName: tokenMetricSpec[2],
    operation: 'Derived from paired native input and output Token observations in the same resource and bucket; no request conversion',
    scope: input?.scope || output?.scope || '', period, queriedAt, aggregation: 'Total', unit: 'Tokens',
    status, samples, value,
    observedPoints: observed.length, ...(period.interval === 'PT1M' ? { observedMinutes: observed.length } : {}),
    latestObservation: observed.at(-1)?.time || null,
    observationLagSeconds: observed.length ? Math.max(0, Math.floor((Date.parse(queriedAt) - Date.parse(observed.at(-1).time) - step) / 1000)) : null,
    message: 'Input plus output Token consumption only. Both native Token observations must exist in the same bucket. Missing Token data stays missing; requests, service calls and billing are not converted into Tokens.',
  };
}
