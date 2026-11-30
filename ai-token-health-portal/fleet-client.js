import { performance } from 'node:perf_hooks';
import { controlError, exactObject, licenseCheckSeconds, licensePolicy, licenseTtlSeconds, reportingPolicy, secret, secretPattern } from './control-store.js';
import { normalizeActivationCode } from './company-bootstrap.js';
import { createLicenseVerifier } from './license-protocol.js';
import { trustedLicensePublicKey } from './license-issuer.js';

export function createFleetClient({ store, version, features, logger = console, fetchImpl = fetch, start = false,
  monotonicClock = () => performance.now(), wallClock = Date.now, licensePublicKey = trustedLicensePublicKey }) {
  let active = false, activating = false, stopped = false, consentRevision = 0;
  let timer = null, runtimeTimer = null, licenseTimer = null, monotonic = monotonicClock();
  let licensePromise = null, leaseUntil = 0, leaseWallUntil = 0, licenseEnabled = false, licenseState = 'unactivated', licenseCheckedAt = null, licenseReason = '';
  const verifyLicense = createLicenseVerifier(licensePublicKey);
  const requests = new Map();
  const stopping = () => controlError('Company synchronization is stopping. Retry after the service restarts.', 503);
  const superseded = () => controlError('A newer reporting choice replaced this request.', 409);
  const runtime = () => {
    if (stopped) return;
    const tick = monotonicClock();
    store.recordRuntime((tick - monotonic) / 1000);
    monotonic = tick;
  };
  const call = async (endpoint, body, credential = null) => {
    if (stopped) throw stopping();
    const installation = store.installationSecret();
    if (!installation) throw controlError('This VM has no company enrollment.', 409);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    requests.set(controller, endpoint);
    try {
      const response = await fetchImpl(`${installation.providerUrl}/api/fleet/${installation.id}/${endpoint}`, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw controlError(`Provider ${endpoint} request was rejected (${response.status}).`,
        [401, 403, 409, 410, 429].includes(response.status) ? response.status : 502);
      if (Number(response.headers.get('content-length') || 0) > 8192) throw new Error('Provider response is too large.');
      const text = await response.text();
      if (stopped) throw stopping();
      if (Buffer.byteLength(text) > 8192) throw new Error('Provider response is too large.');
      return JSON.parse(text);
    } catch (error) {
      if (error.status) throw error;
      throw controlError('The provider could not be reached securely. Please retry; no successful sync was recorded.', 502);
    } finally {
      clearTimeout(timeout); requests.delete(controller);
    }
  };
  const licenseStatus = () => {
    const required = store.edition === 'customer', installation = store.localInstallation();
    if (required && licenseEnabled && (monotonicClock() >= leaseUntil || wallClock() >= leaseWallUntil)) {
      licenseEnabled = false; licenseState = 'expired';
    }
    const enabled = !required || (!stopped && licenseEnabled);
    return { required, enabled, state: !required ? 'not_required' : enabled ? 'active'
      : licenseState === 'active' ? 'expired' : licenseState,
    checkedAt: licenseCheckedAt, reason: licenseReason, checkAfterSeconds: licenseCheckSeconds,
    ttlSeconds: licenseTtlSeconds, policy: licensePolicy,
    reapplyUrl: installation ? `${installation.providerUrl}/#company-application` : null };
  };
  const checkLicense = () => {
    if (licensePromise) return licensePromise;
    if (stopped || store.edition !== 'customer') return Promise.resolve(licenseStatus());
    const installation = store.installationSecret();
    if (!installation?.activatedAt || !installation.credential) return Promise.resolve(licenseStatus());
    const started = monotonicClock(), startedWall = wallClock(), challenge = secret();
    licensePromise = (async () => {
      try {
        const result = await call('license', { instanceNonce: installation.instanceNonce, version, challenge }, installation.credential);
        exactObject(result, ['installationId', 'instanceNonce', 'challenge', 'enabled', 'reason', 'checkedAt', 'checkAfterSeconds', 'ttlSeconds', 'policy', 'signature']);
        if (result.installationId !== installation.id || result.instanceNonce !== installation.instanceNonce
          || typeof result.enabled !== 'boolean' || typeof result.reason !== 'string' || result.reason.length > 500
          || !Number.isFinite(Date.parse(result.checkedAt)) || result.checkAfterSeconds !== licenseCheckSeconds
          || result.ttlSeconds !== licenseTtlSeconds || result.policy !== licensePolicy) {
          throw controlError('The provider returned an invalid license acknowledgement.', 502);
        }
        if (result.challenge !== challenge || !verifyLicense(result, result.signature)) throw controlError('The provider license signature or challenge is invalid.', 502);
        licenseEnabled = result.enabled; leaseUntil = result.enabled ? started + licenseTtlSeconds * 1000 : 0;
        leaseWallUntil = result.enabled ? startedWall + licenseTtlSeconds * 1000 : 0;
        licenseState = result.enabled ? 'active' : 'inactive'; licenseCheckedAt = new Date(wallClock()).toISOString();
        licenseReason = result.reason;
      } catch (error) {
        if (!stopped) {
          if ([401, 403, 410].includes(error.status)) { licenseEnabled = false; leaseUntil = 0; licenseState = 'inactive'; }
          else licenseState = 'unreachable';
          licenseReason = '';
          logger.warn('Company license verification failed', { code: 'license-check-failed', status: error.status || 502 });
        }
      } finally { licensePromise = null; }
      return licenseStatus();
    })();
    return licensePromise;
  };
  const report = async () => {
    if (stopped || active) return;
    const installation = store.installationSecret();
    if (!installation?.activatedAt || (!installation.consentPending && !installation.reportingEnabled)) return;
    const revision = consentRevision;
    active = true;
    try {
      if (installation.consentPending) {
        const result = await call('consent', { instanceNonce: installation.instanceNonce, enabled: installation.reportingEnabled,
          policy: reportingPolicy, sequence: store.nextSequence() }, installation.credential);
        if (stopped || revision !== consentRevision) return;
        if (result.reportingEnabled !== installation.reportingEnabled || result.policy !== reportingPolicy) {
          throw new Error('Invalid consent acknowledgement.');
        }
        store.setLocalReporting(installation.reportingEnabled, false);
        store.reportResult();
        return;
      }
      runtime();
      const local = store.localInstallation();
      const sequence = store.nextSequence();
      const result = await call('heartbeat', { instanceNonce: installation.instanceNonce, sequence, version,
        serviceSeconds: local.serviceSeconds, activeSeconds: local.activeSeconds,
        features: features(), resources: local.resources }, installation.credential);
      if (stopped || revision !== consentRevision) return;
      if (result.accepted !== true || result.sequence !== sequence) throw new Error('Invalid provider acknowledgement.');
      store.reportResult();
    } catch (error) {
      if (stopped || revision !== consentRevision) return;
      store.reportResult(installation.consentPending
        ? 'Consent synchronization failed. Local reporting is stopped until this is resolved.'
        : 'Usage synchronization failed. The provider has not confirmed a new heartbeat.');
      logger.warn('Company synchronization failed', { code: installation.consentPending ? 'consent-sync-failed' : 'usage-sync-failed', status: error.status || 502 });
    } finally { active = false; }
  };
  if (start) {
    runtimeTimer = setInterval(runtime, 30000);
    timer = setInterval(() => void report(), 300000);
    runtimeTimer.unref(); timer.unref();
    if (store.edition === 'customer') {
      licenseTimer = setInterval(() => void checkLicense(), licenseCheckSeconds * 1000);
      licenseTimer.unref(); void checkLicense();
    }
  }
  return {
    licenseStatus, checkLicense,
    licenseGate(req, res, next) {
      if (!/^\/api(?:\/|$)/i.test(req.path) || !licenseStatus().required || licenseStatus().enabled
        || /^\/api\/control\/installation(?:\/(?:activate|license|reporting))?\/?$/.test(req.path)) return next();
      res.set('X-Portal-License-Required', '1').status(423).json({
        code: 'license-required', error: 'This installation has no active online license. Reapply with more supporting information or contact the provider.',
        license: licenseStatus(),
      });
    },
    async activate(code) {
      if (stopped) throw stopping();
      if (activating) throw controlError('Activation is already in progress.', 409);
      const installation = store.installationSecret();
      if (!installation) throw controlError('This VM has no company enrollment.', 409);
      let normalized;
      try { normalized = normalizeActivationCode(code); } catch (error) { throw controlError(error.message); }
      const revision = consentRevision;
      activating = true;
      try {
        const result = await call('activate', { activationCode: normalized, instanceNonce: installation.instanceNonce, version });
        if (stopped) throw stopping();
        if (revision !== consentRevision) throw superseded();
        try {
          exactObject(result, ['activated', 'activatedAt', 'credential', 'reportingEnabled', 'intervalSeconds', 'policy']);
        } catch {
          throw controlError('The provider returned an invalid activation acknowledgement.', 502);
        }
        if (result.activated !== true || !secretPattern.test(result.credential) || !Number.isFinite(Date.parse(result.activatedAt))
          || typeof result.reportingEnabled !== 'boolean' || result.intervalSeconds !== 300 || result.policy !== reportingPolicy) {
          throw controlError('The provider returned an invalid activation acknowledgement.', 502);
        }
        store.saveActivation(result);
        await checkLicense();
        await report();
        if (stopped) throw stopping();
        return store.localInstallation();
      } finally {
        activating = false;
      }
    },
    async consent(enabled) {
      if (stopped) throw stopping();
      const installation = store.installationSecret();
      if (!installation?.activatedAt) throw controlError('Activate this company installation first.', 409);
      const revision = ++consentRevision;
      store.setLocalReporting(false, true);
      for (const [request, endpoint] of requests) if (['heartbeat', 'consent'].includes(endpoint)) request.abort();
      try {
        const result = await call('consent', { instanceNonce: installation.instanceNonce, enabled, policy: reportingPolicy,
          sequence: store.nextSequence() }, installation.credential);
        if (stopped) throw stopping();
        if (revision !== consentRevision) throw superseded();
        if (result.reportingEnabled !== enabled || result.policy !== reportingPolicy) throw new Error('Invalid consent acknowledgement.');
        store.setLocalReporting(enabled, false); store.reportResult();
      } catch (error) {
        if (stopped) throw stopping();
        if (revision !== consentRevision) throw superseded();
        store.reportResult(enabled ? 'Consent was not synchronized; reporting was not enabled.' : 'Local reporting is stopped. Provider consent withdrawal is pending; retry or wait for the next five-minute synchronization.');
        throw error.status ? error : controlError('Consent synchronization failed.', 502);
      }
      if (enabled) await report();
      if (stopped) throw stopping();
      if (revision !== consentRevision) throw superseded();
      return store.localInstallation();
    },
    activity() { if (!stopped && licenseStatus().enabled) { runtime(); store.recordActivity(); } },
    report,
    stop() {
      if (stopped) return;
      runtime();
      stopped = true; leaseUntil = 0; clearInterval(timer); clearInterval(runtimeTimer); clearInterval(licenseTimer);
      for (const request of requests.keys()) request.abort();
    },
  };
}
