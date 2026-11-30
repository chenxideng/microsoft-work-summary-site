import { createHash } from 'node:crypto';
import { totalTokenSource } from './token-consumption.js';

export const foundryMetricSpecs = [
  ['foundryTokens', 'Foundry project Tokens (input + output)', 'AgentInputTokens + AgentOutputTokens', 'Total'],
  ['foundryInput', 'Foundry project input Tokens', 'AgentInputTokens', 'Total'],
  ['foundryOutput', 'Foundry project output Tokens', 'AgentOutputTokens', 'Total'],
];
const readable = source => ['available', 'no_data'].includes(source?.status);
const failureStatus = sources => ['forbidden', 'throttled', 'unavailable', 'unsupported']
  .find(status => sources.some(source => source?.status === status)) || 'no_data';
const sum = values => {
  const known = values.filter(value => value !== null && value !== undefined);
  if (!known.length) return null;
  const result = known.reduce((total, value) => total + value, 0);
  if (!Number.isFinite(result)) throw new Error('Foundry project Token observations overflowed the total.');
  return result;
};

export function foundryProjectSources({ scope, period, queriedAt, projects, inventory }) {
  const step = { PT1M: 60000, PT1H: 3600000, P1D: 86400000 }[period.interval];
  const count = period.minutes ?? period.hours ?? period.days;
  if (!step || !Number.isInteger(count) || count < 1 || count > 1440) throw new Error('Invalid Foundry metric window.');
  const inventoryComplete = inventory.status === 'available';
  const membership = createHash('sha256').update(JSON.stringify([scope.toLowerCase(), inventoryComplete,
    projects.map(project => project.id.toLowerCase()).sort()])).digest('hex');
  const members = projects.map(project => ({ ...project,
    tokens: totalTokenSource(project.sources, period, queriedAt),
    input: project.sources.find(source => source.id === 'input'),
    output: project.sources.find(source => source.id === 'output'),
  }));
  return foundryMetricSpecs.map(([id, label, metricName, aggregation]) => {
    const key = id === 'foundryTokens' ? 'tokens' : id === 'foundryInput' ? 'input' : 'output';
    const sources = members.map(member => member[key]);
    const available = sources.filter(readable);
    const points = Array.from({ length: count }, (_, index) => {
      const time = new Date(Date.parse(period.from) + index * step).toISOString();
      const values = sources.map(source => readable(source) && source.samples?.[index]?.time === time
        ? source.samples[index].value : null);
      return { time, value: sum(values), reportingProjects: values.filter(value => value !== null && value !== undefined).length };
    });
    const observed = points.filter(point => point.value !== null);
    const complete = inventoryComplete && members.length > 0 && points.every(point => point.reportingProjects === members.length);
    const unauthorized = inventory.code === 'azure_401' || members.some(member => member.sources.some(source => source.code === 'azure_401'));
    return {
      id, label, metricName, aggregation, provider: 'Microsoft Foundry / Azure Monitor',
      operation: 'Read native AgentInputTokens and AgentOutputTokens per Foundry project; pair within each project before summing; do not add Account metrics',
      scope, period, queriedAt, membership, telemetryKind: 'foundry-project',
      unit: id === 'foundryTokens' ? 'Tokens' : 'Count',
      status: observed.length ? 'available' : !inventoryComplete ? inventory.status : available.length ? 'no_data' : failureStatus(sources),
      ...(unauthorized ? { code: 'azure_401' } : {}),
      value: sum(points.map(point => point.value)), samples: points,
      ...(period.interval === 'P1D' ? { daily: points.map(point => ({ date: point.time.slice(0, 10), value: point.value })),
        observedDays: observed.length } : { observedPoints: observed.length, ...(period.interval === 'PT1M' ? { observedMinutes: observed.length } : {}) }),
      latestObservation: observed.at(-1)?.time || null,
      observationLagSeconds: observed.length ? Math.max(0, Math.floor((Date.parse(queriedAt) - Date.parse(observed.at(-1).time) - step) / 1000)) : null,
      projectCoverage: { expectedProjects: inventoryComplete ? members.length : null,
        readableProjects: available.length, inventoryComplete, complete },
      evidenceScopes: members.map(member => ({ id: member.id, name: member.name, status: member[key]?.status || 'unavailable' })),
      issues: !inventoryComplete ? [{ status: inventory.status, message: inventory.message }] : members.flatMap(member =>
        readable(member[key]) ? [] : [{ projectId: member.id, status: member[key]?.status || 'unavailable', message: member[key]?.message || 'Project Token telemetry is unavailable.' }]),
      message: 'Known Foundry project Token observations only, not all direct model traffic or an Account-wide total. AgentInputTokens includes cached input; cache counters are not added again. Input/output are paired in the same project and bucket. Missing data stays missing.',
    };
  });
}
