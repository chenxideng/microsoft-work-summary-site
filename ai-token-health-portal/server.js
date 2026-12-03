import express from 'express';
import { APP_VERSION } from './version.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { buildDashboard, parseFilters, answerQuestion } from './analytics.js';
import { createFabricReader, fabricConfigured } from './fabric.js';
import { createAzureAuth } from './azure-auth.js';
import { createPortalAuth } from './portal-auth.js';
import { createControlStore } from './control-store.js';
import { createControlPlane } from './control-plane.js';
import { createFleetClient } from './fleet-client.js';
import { installProposalDownloads } from './proposal-downloads.js';
import { createAccessLogStore } from './access-log-store.js';
import { createAccessGeolocation } from './access-geolocation.js';
import { createAccessLogging } from './access-logging.js';
import { createAzureReader, trendPeriod, validateResource, validateSubscription } from './azure-data.js';
import { createAlertStore } from './alert-store.js';
import { createBusinessConfigurationStore } from './business-configuration-store.js';
import { businessConfigurationTemplate, configurationError } from './business-configuration.js';
import { verifyRuntimePermissions } from './fabric-runtime.js';
import { alertError, alertWindow, evaluateAlert, newAlert, startAlertWorker, validateAlert } from './alerts.js';
import { createAlertMonitor } from './alert-monitor.js';
import { createDemoContent, demoProvenance, demoAlertInventory, previewDemoAlert, readDemoSnapshot } from './demo-content.js';

export function authConfigured(env) {
  return Boolean(env.ENTRA_TENANT_ID && env.ENTRA_CLIENT_ID && env.ENTRA_API_AUDIENCE && env.ENTRA_API_SCOPE);
}

export function validateIdentity(payload, env) {
  if (payload.tid !== env.ENTRA_TENANT_ID || typeof payload.oid !== 'string' || !payload.oid) {
    const error = new Error('Identity is outside the permitted tenant.');
    error.status = 403;
    throw error;
  }
  const roles = Array.isArray(payload.roles) ? payload.roles.filter(r => typeof r === 'string') : [];
  const scope = typeof payload.scp === 'string' ? payload.scp.split(' ') : [];
  if (!scope.includes('usage.read') && !roles.includes('Usage.Reader') && !roles.includes('Usage.Admin')) {
    const error = new Error('The usage.read permission is required.');
    error.status = 403;
    throw error;
  }
  return { tid: payload.tid, oid: payload.oid, admin: roles.includes('Usage.Admin') };
}

export function createApp({ env = process.env, now = () => new Date(), readFabric = createFabricReader(env), verifyToken, logger = console, azureAuthOptions = {}, portalAuthOptions = {}, azureReader, alertStore, businessConfigurationStore, controlStore, releaseFixture, fleetFetch, fleetLicensePublicKey, accessLogStore, accessGeolocation,
  startMonitoring = false, demoSnapshot = null, version = APP_VERSION } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  const basePath = env.BASE_PATH || '';
  if (basePath && !/^\/[a-z0-9-]+$/.test(basePath)) throw new Error('BASE_PATH must be an empty string or one simple path segment.');
  const fx = Number(env.USD_HKD_RATE || 7.8);
  if (!Number.isFinite(fx) || fx <= 0) throw new Error('USD_HKD_RATE must be positive.');
  const router = express.Router();
  const control = controlStore || (env.PORTAL_STATE_PATH ? createControlStore({
    filename: env.PORTAL_STATE_PATH, edition: env.CONTROL_EDITION || 'provider', clock: () => now().getTime(),
    bootstrap: { username: env.PORTAL_LOGIN_USERNAME, passwordHash: env.PORTAL_LOGIN_PASSWORD_HASH,
      mustChangePassword: env.PORTAL_INITIAL_PASSWORD_CHANGE === 'true' },
    installation: env.CONTROL_INSTALLATION_ID ? { id: env.CONTROL_INSTALLATION_ID, providerUrl: env.CONTROL_PROVIDER_URL,
      reportingEnabled: env.CONTROL_TELEMETRY_CONSENT === 'true', production: env.NODE_ENV === 'production' } : null,
  }) : null);
  if (!control && [env.CONTROL_EDITION, env.CONTROL_INSTALLATION_ID, env.CONTROL_PROVIDER_URL, env.CONTROL_RELEASE_PATH].some(Boolean)) {
    throw new Error('Control-plane configuration requires a persistent PORTAL_STATE_PATH.');
  }
  for (const name of ['PORTAL_INITIAL_PASSWORD_CHANGE', 'CONTROL_TELEMETRY_CONSENT']) {
    if (env[name] && !['true', 'false'].includes(env[name])) throw new Error(`${name} must be true or false.`);
  }
  const portalAuth = createPortalAuth({ env, basePath, store: control, ...portalAuthOptions });
  const azureAuth = createAzureAuth({ env, basePath, logger, ...azureAuthOptions });
  const azure = azureReader || createAzureReader({ clock: now, logger });
  const alerts = alertStore || createAlertStore(env);
  if (env.FABRIC_BUSINESS_CONFIG_ENABLED && !['true', 'false'].includes(env.FABRIC_BUSINESS_CONFIG_ENABLED)) {
    throw new Error('FABRIC_BUSINESS_CONFIG_ENABLED must be true or false.');
  }
  const businessEnabled = env.FABRIC_BUSINESS_CONFIG_ENABLED === 'true';
  const business = businessConfigurationStore || createBusinessConfigurationStore({
    enabled: businessEnabled, sqlStore: alerts, tenantId: env.ALERT_TENANT_ID
  });
  const demoContent = demoSnapshot?.content || createDemoContent(now());
  const demoStorage = demoProvenance(demoSnapshot);
  const monitorEnabled = env.ALERT_MONITOR_ENABLED === 'true' && alerts.configured;
  const fleet = control ? createFleetClient({ store: control, version, logger, fetchImpl: fleetFetch, licensePublicKey: fleetLicensePublicKey,
    start: startMonitoring, features: () => ({ azureConfigured: azureAuth.configured, fabricConfigured: fabricConfigured(env),
      alertsConfigured: alerts.configured, backgroundMonitoring: Boolean(monitorEnabled && startMonitoring) }) }) : null;
  const visits = control?.edition === 'provider' ? createAccessLogging({
    store: accessLogStore || createAccessLogStore({ filename: env.PORTAL_STATE_PATH
      ? path.join(path.dirname(env.PORTAL_STATE_PATH), 'access-events.sqlite') : ':memory:', clock: () => now().getTime() }),
    geolocation: accessGeolocation || createAccessGeolocation({ filename: env.PORTAL_ACCESS_GEOIP_DATABASE_PATH, now, logger }),
    auth: portalAuth, basePath, logger, now, start: startMonitoring,
  }) : null;
  const plane = control ? createControlPlane({ env, store: control, auth: portalAuth, fleet, visits, releaseFixture, logger }) : null;
  let controlStopped = false;
  app.locals.stopControlPlane = () => {
    if (!controlStopped) { controlStopped = true; visits?.stop(); fleet?.stop(); control?.close(); }
  };
  const monitorRead = startMonitoring && monitorEnabled ? createAlertMonitor({ env, azure, clock: now }) : null;
  app.locals.stopAlertWorker = startMonitoring && monitorEnabled
    ? startAlertWorker({ store: alerts, read: (...args) => {
      if (fleet && !fleet.licenseStatus().enabled) throw alertError('An active customer license is required for background monitoring.', 423);
      return monitorRead(...args);
    }, logger, clock: now }) : () => {};
  const jwks = authConfigured(env) ? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/discovery/v2.0/keys`)) : null;
  let privateStatus = fabricConfigured(env) ? 'not_checked' : 'not_configured';
  for (const key of ['FABRIC_RUNTIME_VERIFY_ON_START', 'FABRIC_RUNTIME_USAGE_ENABLED']) {
    if (env[key] && !['true', 'false'].includes(env[key])) throw new Error(`${key} must be true or false.`);
  }
  const runtimeVerification = { enabled: env.FABRIC_RUNTIME_VERIFY_ON_START === 'true',
    status: 'not_requested', checkedAt: null, errorCode: null };
  const runtimeUsage = env.FABRIC_RUNTIME_USAGE_ENABLED === 'true';
  if (runtimeUsage && (!fabricConfigured(env) || !env.FABRIC_SQL_AUTH_MODE
    || env.FABRIC_SQL_SERVER !== env.ALERT_SQL_SERVER || env.FABRIC_SQL_DATABASE !== env.ALERT_SQL_DATABASE
    || env.FABRIC_SQL_AUTH_TENANT_ID !== (env.ALERT_SQL_AUTH_TENANT_ID || env.ALERT_TENANT_ID)
    || (env.FABRIC_SQL_CLIENT_ID || '') !== (env.ALERT_SQL_CLIENT_ID || '')
    || (env.FABRIC_SQL_CERTIFICATE_PATH || '') !== (env.ALERT_SQL_CERTIFICATE_PATH || ''))) {
    throw new Error('Verified Fabric usage and alert storage must use the same explicitly configured runtime target and identity.');
  }
  app.locals.fabricRuntimeReady = Promise.resolve();
  if (startMonitoring && runtimeVerification.enabled) {
    runtimeVerification.status = 'checking';
    app.locals.fabricRuntimeReady = alerts.connect(pool => verifyRuntimePermissions(pool, {
      database: env.ALERT_SQL_DATABASE, enableUsage: runtimeUsage, enableConfiguration: businessEnabled
    })).then(() => {
      runtimeVerification.status = 'connected';
      runtimeVerification.checkedAt = now().toISOString();
      if (runtimeUsage) privateStatus = 'connected';
    }).catch(error => {
      runtimeVerification.status = 'unavailable';
      runtimeVerification.checkedAt = now().toISOString();
      runtimeVerification.errorCode = error.code === 'RUNTIME_SQL_PERMISSIONS_MISSING'
        || error.code === 'RUNTIME_USAGE_VIEW_UNAVAILABLE' ? error.code : 'RUNTIME_SQL_CONNECTION_FAILED';
      if (runtimeUsage) privateStatus = 'unavailable';
      logger.error('Fabric runtime startup verification failed', { code: runtimeVerification.errorCode });
    });
  }
  const rateBuckets = new Map();
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://login.microsoftonline.com; frame-src https://login.microsoftonline.com; base-uri 'self'; form-action 'self' https://login.microsoftonline.com; frame-ancestors 'none'"
    });
    if (req.path.includes('/api/') || req.path.endsWith('/healthz')) res.set('Cache-Control', 'no-store');
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  if (visits) app.use(visits.middleware);
  app.use(`${basePath}/api/configuration`, express.json({ limit: '64kb' }));
  app.use(express.json({ limit: '8kb' }));
  router.get('/healthz', (req, res) => res.json({ status: 'ok', mode: 'demo_available', database: privateStatus, fabricConfigured: fabricConfigured(env), authenticationConfigured: authConfigured(env), azureLoginConfigured: azureAuth.configured,
    alerts: { configured: alerts.configured, database: alerts.status || 'not_checked', backgroundEnabled: Boolean(monitorEnabled && startMonitoring) },
    fabricRuntime: { ...runtimeVerification,
      status: runtimeVerification.enabled && alerts.status === 'unavailable' ? 'unavailable' : runtimeVerification.status },
    businessConfiguration: { configured: business.configured, database: business.status,
      source: 'Fabric SQL Database', localFallback: false },
    demoContent: demoStorage, portalLoginEnabled: portalAuth.enabled,
    controlPlane: { configured: Boolean(control), database: control ? control.health() : 'not_configured', edition: control?.edition || null },
    ...(visits ? { accessLogging: visits.status() } : {}), version }));
  portalAuth.install(router, { revokeAzure: azureAuth.revoke, publicConfiguration: plane?.publicConfiguration });
  plane?.installPublic(router);
  installProposalDownloads(router);
  router.use(portalAuth.gate);
  if (fleet) router.use(fleet.licenseGate);
  router.get('/api/config', (req, res) => res.json({
    demoAvailable: true, fabricConfigured: fabricConfigured(env), authConfigured: authConfigured(env),
    tenantId: env.ENTRA_TENANT_ID || null, clientId: env.ENTRA_CLIENT_ID || null,
    scope: env.ENTRA_API_SCOPE || null, basePath, liveConfigured: azureAuth.configured, livePath: `${basePath}/live/`,
    businessConfigurationPath: `${basePath}/configuration/`, demoContent: demoStorage
  }));
  router.use('/api', (req, res, next) => {
    const tick = Date.now();
    for (const [key, bucket] of rateBuckets) if (tick - bucket.start > 60000) rateBuckets.delete(key);
    const key = req.ip;
    const bucket = rateBuckets.get(key) || { start: tick, count: 0 };
    if (++bucket.count > 180 || rateBuckets.size > 10000) {
      res.set('Retry-After', '60');
      return res.status(429).json({ error: 'Too many requests. Retry in one minute.' });
    }
    rateBuckets.set(key, bucket);
    next();
  });
  plane?.installPrivate(router);
  router.use(['/api/demo/dashboard', '/api/live/dashboard'], portalAuth.permit('consumption.view'));
  router.use(['/api/demo/assistant', '/api/live/assistant'], portalAuth.permit('assistant.view'));
  router.use(/^\/api\/azure\/(?:tenants|subscriptions|resources|dashboard|minute|trend|aggregate|aggregate-trend)(?:\/|$)/, portalAuth.permit('consumption.view'));
  const authorize = async (req, res, next) => {
    const match = /^Bearer ([^\s]+)$/.exec(req.get('authorization') || '');
    if (!match) return res.status(401).json({ error: 'Sign in to access private usage data.' });
    if (!authConfigured(env)) return res.status(503).json({ error: 'Microsoft Entra authentication is not configured. Demo remains available.' });
    try {
      const payload = verifyToken ? await verifyToken(match[1]) : (await jwtVerify(match[1], jwks, {
        issuer: `https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/v2.0`,
        audience: env.ENTRA_API_AUDIENCE, algorithms: ['RS256']
      })).payload;
      req.usageIdentity = validateIdentity(payload, env);
      next();
    } catch (error) {
      logger.warn('AI portal authentication rejected', { code: error.code || 'invalid_identity' });
      res.status(error.status === 403 ? 403 : 401).json({ error: error.status === 403 ? error.message : 'Invalid or expired access token.' });
    }
  };
  const dashboard = async (req, mode) => {
    let filters;
    try { filters = parseFilters(req.query); }
    catch (error) { error.status = 400; throw error; }
    const timestamp = now();
    if (mode === 'demo') return buildDashboard(demoContent.rows, filters, {
      now: new Date(demoContent.scenarioAt), fx, mode, updatedAt: demoSnapshot?.publishedAt || null });
    try {
      const parameters = businessEnabled ? await business.read({
        tenantId: req.usageIdentity.tid, objectId: req.usageIdentity.oid
      }) : null;
      if (businessEnabled && !parameters) {
        throw configurationError('No business configuration has been explicitly saved in Fabric for this tenant. Configure it first; no local or Demo defaults were substituted.', 503);
      }
      const data = await readFabric(req.usageIdentity);
      privateStatus = 'connected';
      return { ...buildDashboard(data.rows, filters, { now: timestamp, fx, mode: 'live',
        updatedAt: data.updatedAt, configuration: parameters?.document || null }),
      ...(parameters ? { businessConfiguration: { revision: parameters.revision,
        updatedAt: parameters.updatedAt, source: parameters.source, runtimeRead: true } } : {}) };
    } catch (error) {
      privateStatus = fabricConfigured(env) ? 'unavailable' : 'not_configured';
      throw error;
    }
  };
  const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  router.get('/api/demo/alerts', portalAuth.permit('alerts.view'), (req, res) => {
    if (Object.keys(req.query).length) throw alertError('Demo alert scenarios do not accept portfolio filters.');
    res.json(demoAlertInventory(demoContent, demoStorage));
  });
  router.post('/api/demo/alerts/preview', portalAuth.permit('alerts.edit'), (req, res) => res.json(previewDemoAlert(demoContent, req.body)));
  azureAuth.install(router);
  const configurationIdentity = req => req.azureSession.identity;
  const noConfigurationFilters = (req, res, next) => Object.keys(req.query).length
    ? res.status(400).json({ error: 'Business configuration uses the authenticated tenant; filters and overrides are not accepted.' }) : next();
  router.get('/api/configuration/template', portalAuth.permit('configuration.view'), azureAuth.authorized,
    noConfigurationFilters, (req, res) => res.json({
      persisted: false, source: 'Shipped example only; not active live configuration',
      document: businessConfigurationTemplate()
    }));
  router.get('/api/configuration', portalAuth.permit('configuration.view'), azureAuth.authorized,
    noConfigurationFilters, asyncRoute(async (req, res) => {
      const value = await business.read(configurationIdentity(req));
      if (!value) return res.status(404).json({ error: 'No Fabric business configuration exists for this tenant. First review and explicitly save a document with expectedRevision 0.',
        code: 'configuration-not-created', persisted: false, localFallback: false });
      res.json(value);
    }));
  router.put('/api/configuration', portalAuth.permit('configuration.edit'), azureAuth.authorized,
    portalAuth.csrf, noConfigurationFilters, asyncRoute(async (req, res) => {
      if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length !== 2
        || !Object.hasOwn(req.body, 'document') || !Object.hasOwn(req.body, 'expectedRevision')) {
        throw configurationError('Supply only document and expectedRevision. Identity is taken from the authenticated session.');
      }
      const value = await business.save(configurationIdentity(req), req.body.document, req.body.expectedRevision);
      res.status(req.body.expectedRevision === 0 ? 201 : 200).json(value);
    }));
  router.get('/api/configuration/history', portalAuth.permit('configuration.view'), azureAuth.authorized,
    noConfigurationFilters, asyncRoute(async (req, res) => res.json({
      source: 'Fabric SQL Database', items: await business.history(configurationIdentity(req))
    })));
  const sameOrigin = (req, res, next) => {
    if (!env.AZURE_PORTAL_ORIGIN || req.get('origin') !== new URL(env.AZURE_PORTAL_ORIGIN).origin
      || req.get('x-alert-request') !== '1') return res.status(403).json({ error: 'A same-origin alert request is required.' });
    next();
  };
  const alertTenant = req => {
    if (!alerts.configured) throw alertError('Fabric writable SQL database is not configured.', 503);
    if (alerts.tenantId?.toLowerCase() !== req.azureSession.identity.tenantId.toLowerCase()) throw alertError('Alert storage is not enabled for this tenant.', 403);
    return req.azureSession.identity;
  };
  router.get('/api/azure/alerts', portalAuth.permit('alerts.view'), azureAuth.authorized, asyncRoute(async (req, res) => {
    if (Object.keys(req.query).length) throw alertError('Alert inventory does not accept filters.');
    const tenantEnabled = alerts.tenantId?.toLowerCase() === req.azureSession.identity.tenantId.toLowerCase();
    const configuration = { configured: alerts.configured, tenantEnabled, monitorEnabled,
      storage: 'Fabric SQL Database', notificationChannels: ['in_app'] };
    if (!alerts.configured || !tenantEnabled) return res.json({ ...configuration, rules: [], events: [] });
    res.json({ ...configuration, ...await alerts.list(req.azureSession.identity) });
  }));
  router.post('/api/azure/alerts/preview', portalAuth.permit('alerts.edit'), azureAuth.authorized, sameOrigin, asyncRoute(async (req, res) => {
    const rule = validateAlert(req.body);
    const token = await azureAuth.accessToken(req.azureSession);
    await azure.assertResourceAccess(token, rule.subscription, rule.resource);
    const window = alertWindow(rule, now());
    const observation = window.active ? await azure.alertObservation(token, rule, {
      from: new Date(window.from - (rule.kind === 'spike' ? 7 * 86400000 : 0)).toISOString(),
      to: new Date(window.to).toISOString()
    }) : {};
    res.json({ ...evaluateAlert(rule, observation, now()), preview: true, persisted: false, notificationSent: false });
  }));
  router.post('/api/azure/alerts', portalAuth.permit('alerts.edit'), azureAuth.authorized, sameOrigin, asyncRoute(async (req, res) => {
    const identity = alertTenant(req), rule = newAlert(req.body, identity, now());
    await azure.assertResourceAccess(await azureAuth.accessToken(req.azureSession), rule.subscription, rule.resource);
    res.status(201).json(await alerts.save(identity, rule));
  }));
  for (const method of ['put', 'delete']) router[method]('/api/azure/alerts/:id', portalAuth.permit('alerts.edit'), azureAuth.authorized, sameOrigin, asyncRoute(async (req, res) => {
    const identity = alertTenant(req);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(req.params.id)
      || !Number.isInteger(req.body?.version) || req.body.version < 1 || req.body.version >= 2147483647) throw alertError('Provide a policy ID and current version.');
    if (method === 'delete') {
      if (Object.keys(req.body).some(key => key !== 'version')) throw alertError('Unsupported delete fields.');
      await alerts.remove(identity, req.params.id, req.body.version);
      return res.json({ deleted: true });
    }
    const policy = validateAlert(req.body);
    const previous = (await alerts.list(identity)).rules.find(rule => rule.id.toLowerCase() === req.params.id.toLowerCase());
    if (!previous) throw alertError('Policy not found.', 404);
    await azure.assertResourceAccess(await azureAuth.accessToken(req.azureSession), policy.subscription, policy.resource);
    res.json(await alerts.save(identity, { ...previous, ...policy, state: undefined,
      version: req.body.version + 1, updatedAt: now().toISOString() }, req.body.version));
  }));
  for (const kind of ['tenants', 'subscriptions']) {
    router.get(`/api/azure/${kind}`, azureAuth.authorized, asyncRoute(async (req, res) => {
      if (Object.keys(req.query).length) return res.status(400).json({ error: 'This inventory does not accept filters.' });
      const value = await azure[kind](await azureAuth.accessToken(req.azureSession));
      if (control && kind === 'subscriptions') {
        const previous = control.localInstallation()?.resources;
        control.resourceSignal({ observedAt: now().toISOString(), subscriptionObservedAt: now().toISOString(),
          resourceObservedAt: previous?.resourceObservedAt ?? null, scope: 'authorized-inventory',
          subscriptions: value.length, enabledSubscriptions: value.filter(item => item.state === 'Enabled').length,
          resources: previous?.resources ?? null, provisionedResources: previous?.provisionedResources ?? null,
          unknownResources: previous?.unknownResources ?? null });
      }
      res.json({ tenantId: req.azureSession.identity.tenantId, value, source: 'Azure Resource Manager; signed-in user delegated access', queriedAt: now().toISOString() });
    }));
  }
  router.get('/api/azure/resources', azureAuth.authorized, asyncRoute(async (req, res) => {
    if (Object.keys(req.query).some(key => key !== 'subscription')) return res.status(400).json({ error: 'Unsupported resource inventory filter.' });
    const subscription = validateSubscription(req.query.subscription);
    const value = await azure.resources(await azureAuth.accessToken(req.azureSession), subscription);
    if (control) {
      const previous = control.localInstallation()?.resources;
      control.resourceSignal({ observedAt: now().toISOString(), subscriptionObservedAt: previous?.subscriptionObservedAt ?? null,
        resourceObservedAt: now().toISOString(), scope: 'selected-subscription',
        subscriptions: previous?.subscriptions ?? null, enabledSubscriptions: previous?.enabledSubscriptions ?? null,
        resources: value.length, provisionedResources: value.filter(item => item.provisioningState === 'Succeeded').length,
        unknownResources: value.filter(item => !item.provisioningState).length });
    }
    res.json({ value,
      source: 'Microsoft.CognitiveServices/accounts; Azure Resource Manager', queriedAt: now().toISOString() });
  }));
  router.get('/api/azure/dashboard', azureAuth.authorized, asyncRoute(async (req, res) => {
    if (Object.keys(req.query).some(key => !['subscription', 'resource', 'days'].includes(key))
      || Object.values(req.query).some(value => typeof value !== 'string')) return res.status(400).json({ error: 'Unsupported or repeated live-data filter.' });
    const result = await azure.dashboard(await azureAuth.accessToken(req.azureSession), req.query.subscription, req.query.resource, Number(req.query.days || 30));
    res.json({ ...result, tenantId: req.azureSession.identity.tenantId });
  }));
  router.get('/api/azure/export', portalAuth.permit('consumption.view', 'exports.view'), azureAuth.authorized, asyncRoute(async (req, res) => {
    if (Object.keys(req.query).some(key => !['subscription', 'resource', 'days'].includes(key))
      || Object.values(req.query).some(value => typeof value !== 'string')) return res.status(400).json({ error: 'Unsupported or repeated export filter.' });
    const subscription = req.query.subscription === undefined ? undefined : validateSubscription(req.query.subscription);
    const days = Number(req.query.days ?? 30), token = await azureAuth.accessToken(req.azureSession);
    trendPeriod('PT1M', days, now());
    const result = req.query.resource === undefined
      ? await azure.aggregate(token, req.azureSession.identity.tenantId, { subscription, days, trend: false })
      : await azure.dashboard(token, subscription, validateResource(req.query.resource, subscription), days);
    res.attachment('ai-usage-live.json').json({ ...result, tenantId: req.azureSession.identity.tenantId });
  }));
  for (const trend of [false, true]) router.get(`/api/azure/aggregate${trend ? '-trend' : ''}`, azureAuth.authorized, asyncRoute(async (req, res) => {
    const keys = trend ? ['subscription', 'days', 'window'] : ['subscription', 'days'];
    if (Object.keys(req.query).some(key => !keys.includes(key))
      || Object.values(req.query).some(value => typeof value !== 'string')) {
      return res.status(400).json({ error: 'Unsupported or repeated aggregate filter. Tenant comes from the signed-in session.' });
    }
    const subscription = req.query.subscription === undefined ? undefined : validateSubscription(req.query.subscription);
    const days = Number(req.query.days ?? 30), window = req.query.window ?? '1h';
    trendPeriod('PT1M', days, now(), window);
    res.json(await azure.aggregate(await azureAuth.accessToken(req.azureSession), req.azureSession.identity.tenantId,
      { subscription, days, window, trend }));
  }));
  router.get('/api/azure/minute', azureAuth.authorized, asyncRoute(async (req, res) => {
    if (Object.keys(req.query).some(key => !['subscription', 'resource'].includes(key))
      || Object.values(req.query).some(value => typeof value !== 'string')) {
      return res.status(400).json({ error: 'Unsupported or repeated minute-data filter.' });
    }
    const subscription = validateSubscription(req.query.subscription);
    const resource = validateResource(req.query.resource, subscription);
    const result = await azure.minute(await azureAuth.accessToken(req.azureSession), subscription, resource);
    res.json({ ...result, tenantId: req.azureSession.identity.tenantId });
  }));
  router.get('/api/azure/trend', azureAuth.authorized, asyncRoute(async (req, res) => {
    if (Object.keys(req.query).some(key => !['subscription', 'resource', 'interval', 'days', 'window'].includes(key))
      || Object.values(req.query).some(value => typeof value !== 'string')) {
      return res.status(400).json({ error: 'Unsupported or repeated trend-data filter.' });
    }
    const subscription = validateSubscription(req.query.subscription);
    const resource = validateResource(req.query.resource, subscription);
    const days = Number(req.query.days || 30);
    if (req.query.window !== undefined && req.query.interval !== 'PT1M') {
      return res.status(400).json({ error: 'The viewing window applies only to one-minute observations.' });
    }
    const window = req.query.window ?? '1h';
    trendPeriod(req.query.interval, days, now(), window);
    const result = await azure.trend(await azureAuth.accessToken(req.azureSession), subscription, resource, req.query.interval, days, window);
    res.json({ ...result, tenantId: req.azureSession.identity.tenantId });
  }));
  for (const mode of ['demo', 'live']) {
    const gates = mode === 'live' ? [authorize] : [];
    router.get(`/api/${mode}/dashboard`, ...gates, asyncRoute(async (req, res) => res.json(await dashboard(req, mode))));
    router.get(`/api/${mode}/export`, portalAuth.permit('consumption.view', 'exports.view'), ...gates, asyncRoute(async (req, res) => {
      res.attachment(`ai-usage-${mode}.json`).json(await dashboard(req, mode));
    }));
    router.post(`/api/${mode}/assistant`, ...gates, asyncRoute(async (req, res) => {
      const { question, language = 'en' } = req.body || {};
      if (typeof question !== 'string' || !question.trim() || question.length > 500 || !['en', 'zh'].includes(language)) return res.status(400).json({ error: 'Provide a question of 1-500 characters and language en or zh.' });
      res.json(answerQuestion(await dashboard(req, mode), question.trim(), language));
    }));
  }
  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
  router.get('/configuration/', portalAuth.permit('configuration.view'), (req, res) =>
    res.set('Cache-Control', 'no-store').sendFile(fileURLToPath(new URL('./configuration.html', import.meta.url))));
  router.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));
  router.get(/^\/live$/, (req, res) => res.redirect(308, `${basePath}/live/`));
  router.get('/live/', (req, res) => res.sendFile(path.join(dist, 'live', 'index.html')));
  router.get(/^\/login$/, (req, res) => res.redirect(308, `${basePath}/login/`));
  router.get('/login/', (req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(dist, 'login', 'index.html')));
  for (const page of ['dashboard', 'admin', 'account', 'download']) {
    router.get(new RegExp(`^/${page}$`), (req, res) => res.redirect(308, `${basePath}/${page}/`));
    router.get(`/${page}/`, (req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(dist, page, 'index.html')));
  }
  router.use(express.static(dist, { index: 'index.html', maxAge: 0 }));
  app.use(basePath || '/', router);
  if (basePath) app.get(basePath, (req, res) => res.redirect(308, `${basePath}/`));
  app.use((error, req, res, next) => {
    logger.error('AI portal request failed', { code: error.code || error.name, status: error.status || 500 });
    if (res.headersSent) return next(error);
    const message = error.code === 'control-plane-rejected' ? error.message
      : error.type === 'entity.parse.failed' ? 'Invalid JSON request body.'
      : error.type === 'entity.too.large' ? 'Request body is too large.'
      : error.status && error.status < 500 ? error.message : 'The data service is unavailable. No demo fallback was substituted.';
    res.status(error.status || 500).json({ error: message });
  });
  return app;
}

export function startServer() {
  const port = Number(process.env.PORT || 8096);
  const app = createApp({ startMonitoring: true, demoSnapshot: readDemoSnapshot() });
  const server = app.listen(port, '127.0.0.1', () => console.log(`AI Consumption Control Tower listening on 127.0.0.1:${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
    app.locals.stopAlertWorker();
    server.close(() => { app.locals.stopControlPlane(); process.exit(0); });
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  startServer();
}
