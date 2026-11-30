import { randomUUID } from 'node:crypto';
import { validateResource } from './azure-data.js';

export const alertError = (message, status = 400) => Object.assign(new Error(message), { status });
const windows = [15, 30, 60, 360, 1440];
const metrics = ['tokens', 'input', 'output', 'requests', 'cost'];
const fields = ['name', 'subscription', 'resource', 'metric', 'kind', 'threshold', 'windowMinutes',
  'timezone', 'startHour', 'endHour', 'consecutive', 'cooldownMinutes', 'severity', 'enabled', 'currency', 'version'];

export function validateAlert(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !fields.includes(key))) throw alertError('Unsupported alert fields.');
  const { name, subscription, resource, metric, kind, threshold, windowMinutes, timezone,
    startHour, endHour, consecutive, cooldownMinutes, severity, enabled, currency } = body;
  validateResource(resource, subscription);
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100
    || !metrics.includes(metric) || !['threshold', 'spike', 'schedule', 'budget'].includes(kind)
    || typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1e15
    || !windows.includes(windowMinutes) || !Number.isInteger(consecutive) || consecutive < 1 || consecutive > 12
    || !Number.isInteger(cooldownMinutes) || cooldownMinutes < 5 || cooldownMinutes > 10080
    || !['warning', 'critical'].includes(severity) || typeof enabled !== 'boolean'
    || typeof timezone !== 'string' || timezone.length > 64
    || !Number.isInteger(startHour) || startHour < 0 || startHour > 23
    || !Number.isInteger(endHour) || endHour < 0 || endHour > 23
    || (kind === 'schedule' && startHour === endHour)
    || (metric === 'cost' ? !/^[A-Z]{3}$/.test(currency || '') : currency !== null)
    || (metric === 'cost' && (!['threshold', 'budget'].includes(kind) || windowMinutes !== 1440 || consecutive !== 1))
    || (kind === 'budget' && metric !== 'cost')) throw alertError('Invalid alert policy values.');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); }
  catch { throw alertError('Select a valid IANA timezone.'); }
  return { name: name.trim(), subscription, resource, metric, kind, threshold, windowMinutes, timezone,
    startHour, endHour, consecutive, cooldownMinutes, severity, enabled, currency };
}

export function newAlert(body, identity, now = new Date()) {
  return { ...validateAlert(body), id: randomUUID(), tenantId: identity.tenantId, ownerId: identity.objectId,
    version: 1, createdAt: now.toISOString(), updatedAt: now.toISOString() };
}

const step = 300000;
export function alertWindow(rule, now = new Date()) {
  const to = Math.floor((now.getTime() - 600000) / step) * step;
  let from = to - rule.windowMinutes * 60000;
  if (rule.kind === 'schedule') {
    const format = new Intl.DateTimeFormat('en-GB', { timeZone: rule.timezone, hour: '2-digit', hourCycle: 'h23' });
    const active = time => {
      const hour = Number(format.format(new Date(time)));
      return rule.startHour < rule.endHour ? hour >= rule.startHour && hour < rule.endHour
        : hour >= rule.startHour || hour < rule.endHour;
    };
    if (!active(to - 1)) return { active: false, from, to };
    from = to - step;
    while (to - from < 48 * 3600000 && active(from - 1)) from -= step;
  }
  return { active: true, from, to };
}

export function evaluateAlert(rule, observation, now = new Date()) {
  const window = alertWindow(rule, now);
  const base = { evaluatedAt: now.toISOString(), windowFrom: new Date(window.from).toISOString(),
    windowTo: new Date(window.to).toISOString(), value: null, baseline: null, threshold: rule.threshold,
    source: rule.metric === 'cost' ? 'Azure Cost Management ActualCost' : 'Azure Monitor PT5M Total',
    analysisSource: observation.analysisSource || 'In-process current-window preview' };
  if (!window.active) return { ...base, status: 'inactive', reason: 'Outside the configured local-time interval.' };
  if (rule.metric === 'cost') {
    const date = new Date(now).toISOString().slice(0, 10);
    const amounts = observation.amounts?.filter(a => a.currency === rule.currency) || [];
    if (!amounts.length || !observation.latestObservation) return { ...base, status: 'no_data', reason: 'No billing observations in the selected native currency.' };
    const daily = amounts.flatMap(a => a.daily);
    const selected = daily.filter(d => rule.kind === 'budget' ? d.date.slice(0, 7) === date.slice(0, 7) : d.date === date);
    if (!selected.length) return { ...base, status: 'no_data', reason: 'Billing for this UTC period has not arrived.' };
    const value = selected.reduce((sum, d) => sum + d.amount, 0);
    if (!Number.isFinite(value)) throw alertError('Invalid billing values.', 502);
    return { ...base, status: value > rule.threshold ? 'breached' : 'normal', value,
      windowFrom: rule.kind === 'budget' ? `${date.slice(0, 7)}-01T00:00:00.000Z` : `${date}T00:00:00.000Z`,
      windowTo: now.toISOString(), sourceObservedAt: observation.latestObservation,
      reason: 'Reported pre-tax billing in native currency; subject to billing delays and adjustments.' };
  }
  const points = new Map((observation.samples || []).map(p => [Date.parse(p.time), p.value]));
  const sum = (from, to) => {
    if (observation.summaries) {
      const summary = observation.summaries.find(item => item.from === from && item.to === to);
      if (!summary || summary.coverage !== (to - from) / step) return null;
      if (typeof summary.total !== 'number' || !Number.isFinite(summary.total) || summary.total < 0) throw alertError('Invalid Fabric analysis result.', 502);
      return summary.total;
    }
    let value = 0;
    for (let time = from; time < to; time += step) {
      const point = points.get(time);
      if (typeof point !== 'number' || !Number.isFinite(point) || point < 0) return null;
      value += point;
    }
    return value;
  };
  const value = sum(window.from, window.to);
  if (value === null) return { ...base, status: 'no_data', reason: 'One or more completed five-minute buckets are missing.' };
  let baseline = null;
  if (rule.kind === 'spike') {
    const history = Array.from({ length: 7 }, (_, i) => sum(window.from - (i + 1) * 86400000, window.to - (i + 1) * 86400000));
    if (history.some(v => v === null)) return { ...base, value, status: 'no_data', reason: 'Seven complete same-UTC-time historical windows are required.' };
    baseline = history.reduce((total, item) => total + item, 0) / 7;
  }
  const breached = rule.kind === 'spike' ? value > baseline * rule.threshold && value >= 1000 : value > rule.threshold;
  return { ...base, value, baseline, status: breached ? 'breached' : 'normal',
    sourceObservedAt: new Date(window.to).toISOString(),
    reason: rule.kind === 'spike' ? 'Seven-day same-UTC-time mean; minimum 1,000 observations in the selected metric.' : 'Sum of complete five-minute buckets; ten-minute ingestion allowance.' };
}

export function transitionAlert(rule, previous = {}, evaluation) {
  const state = { ...previous, evaluatedAt: evaluation.evaluatedAt, evaluation, streak: 0 };
  let event = null;
  if (evaluation.status === 'breached') {
    const gap = Date.parse(evaluation.windowTo) - Date.parse(previous.evaluation?.windowTo);
    state.streak = (Number.isFinite(gap) && gap > step ? 0 : previous.streak || 0) + 1;
    if (state.streak >= rule.consecutive) {
      const remind = previous.firing && Date.parse(evaluation.evaluatedAt) - Date.parse(previous.notifiedAt) >= rule.cooldownMinutes * 60000;
      if (!previous.firing || remind) {
        event = { type: previous.firing ? 'reminder' : 'firing', ...evaluation };
        state.notifiedAt = evaluation.evaluatedAt;
      }
      state.firing = true;
    }
  } else if ((evaluation.status === 'normal' || evaluation.status === 'inactive') && previous.firing) {
    state.firing = false;
    event = { type: 'recovered', ...evaluation };
  }
  return { state, event };
}

export function startAlertWorker({ store, read, logger = console, clock = () => new Date(), intervalMs = 300000 }) {
  let running = false, stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      for (const rule of await store.enabledRules()) {
        if (stopped) break;
        try {
          const observation = await read(rule);
          const evaluatedAt = clock();
          const analyzed = await store.analyze(rule, observation, evaluatedAt);
          await store.recordEvaluation(rule, evaluateAlert(rule, analyzed, evaluatedAt), observation.samples || []);
        } catch (error) {
          logger.error('Alert evaluation failed', { ruleId: rule.id, code: error.code || error.name });
          await store.recordEvaluation(rule, { status: 'no_data', evaluatedAt: clock().toISOString(),
            value: null, reason: 'Monitoring identity, source or telemetry is unavailable. Check service authorization.' }, []);
        }
      }
    } catch (error) {
      logger.error('Alert worker unavailable', { code: error.code || error.name });
    } finally { running = false; }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
