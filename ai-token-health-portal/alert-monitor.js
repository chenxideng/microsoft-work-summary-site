import { createAlertCredential } from './alert-identity.js';
import { alertError, alertWindow } from './alerts.js';

export function createAlertMonitor({ env = process.env, azure, clock = () => new Date(), credential = createAlertCredential(env, 'monitor') }) {
  const cache = new Map();
  return async rule => {
    if (rule.tenantId.toLowerCase() !== env.ALERT_TENANT_ID?.toLowerCase()) throw alertError('Monitoring tenant mismatch.', 403);
    const now = clock(), window = alertWindow(rule, now);
    if (!window.active) return {};
    const from = new Date(window.from - (rule.kind === 'spike' ? 7 * 86400000 : 0)).toISOString();
    const to = new Date(window.to).toISOString();
    const key = JSON.stringify([rule.tenantId, rule.resource.toLowerCase(), rule.metric,
      ...(rule.metric === 'cost' ? [now.toISOString().slice(0, 13)] : [from, to])]);
    for (const [id, value] of cache) if (value.expires < now.getTime()) cache.delete(id);
    if (cache.has(key)) return cache.get(key).value;
    const access = await credential.getToken('https://management.azure.com/.default');
    const observation = await azure.alertObservation(access.token, rule, { from, to });
    if (cache.size >= 1000) throw alertError('Monitoring cache limit reached.', 503);
    cache.set(key, { value: observation, expires: now.getTime() + (rule.metric === 'cost' ? 3600000 : 240000) });
    return observation;
  };
}
