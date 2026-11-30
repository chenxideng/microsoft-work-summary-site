import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import yazl from 'yazl';
import { readCompanyDeploymentAssets } from './deployment-assets.js';
import { bootstrapDocument, companyBundle, installGuide, packageLanguage, packageText } from './company-bootstrap.js';
import { controlError, exactObject, idPattern, permissions, providerUrl, reportingPolicy, secret, secretPattern, versionPattern } from './control-store.js';
import { hashPortalPassword } from './portal-auth.js';
import { accessLogPolicy, accessLogQuery, administrationSections, dashboardSections } from './access-log-store.js';

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const text = (value, field, max, multiline = false) => {
  const invalid = multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || invalid.test(value)) {
    throw controlError(`${field} is required and must be at most ${max} characters.`);
  }
  return value.trim();
};

export function companyApplication(input) {
  exactObject(input, ['companyName', 'location', 'useCase', 'startAt', 'contactName', 'contactEmail', 'telemetryConsent', 'policy', 'language']);
  const result = { companyName: text(input.companyName, 'Company name', 160), location: text(input.location, 'Company location', 160),
    useCase: text(input.useCase, 'AI use case', 2000, true), contactName: text(input.contactName, 'Contact name', 100),
    contactEmail: text(input.contactEmail, 'Company email', 254), startAt: input.startAt, telemetryConsent: input.telemetryConsent,
    language: input.language ?? 'en' };
  if (!['en', 'zh', 'zh-CN'].includes(result.language)) throw controlError('Select a supported document language.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.contactEmail) || typeof input.telemetryConsent !== 'boolean'
    || input.policy !== reportingPolicy || typeof input.startAt !== 'string' || !Number.isFinite(Date.parse(input.startAt))
    || new Date(input.startAt).toISOString() !== input.startAt || Date.parse(input.startAt) < 0
    || Date.parse(input.startAt) > Date.UTC(2100, 0, 1)) throw controlError('Provide a company email, a valid launch time and an explicit reporting choice.');
  return result;
}

function distribution(env, fixture) {
  if (fixture) return fixture;
  if (!env.CONTROL_RELEASE_PATH && !env.CONTROL_RELEASE_SHA256) return null;
  if (!env.CONTROL_RELEASE_PATH || !path.isAbsolute(env.CONTROL_RELEASE_PATH) || !/^[a-f0-9]{64}$/.test(env.CONTROL_RELEASE_SHA256 || '')) {
    throw new Error('A verified CONTROL_RELEASE_PATH and CONTROL_RELEASE_SHA256 are required together.');
  }
  const file = env.CONTROL_RELEASE_PATH, filename = path.basename(file);
  const match = /^ai-consumption-control-tower-v(\d+\.\d+\.\d+)-linux-x64\.run$/.exec(filename);
  if (!match || lstatSync(file).isSymbolicLink() || !statSync(file).isFile() || statSync(file).size > 512 * 1024 * 1024) throw new Error('The distribution must be a regular compiled Linux release.');
  const bytes = readFileSync(file);
  if (!bytes.subarray(0, 256).includes(Buffer.from('#!/usr/bin/env bash'))
    || createHash('sha256').update(bytes).digest('hex') !== env.CONTROL_RELEASE_SHA256) throw new Error('The compiled distribution checksum is invalid.');
  const stat = statSync(file);
  return { file, filename, version: match[1], size: stat.size, mtime: stat.mtimeMs };
}

export function createControlPlane({ env, store, auth, fleet, visits = null, releaseFixture = null, logger = console }) {
  packageLanguage(env.PORTAL_DEFAULT_LANGUAGE || 'en');
  const release = store.edition === 'provider' ? distribution(env, releaseFixture) : null;
  const url = store.edition === 'provider'
    ? providerUrl(`${env.AZURE_PORTAL_ORIGIN || ''}${env.BASE_PATH || ''}`, env.NODE_ENV === 'production') : null;
  const buckets = new Map();
  let activeDownloads = 0, activeHashes = 0, releaseRejected = false;
  const releaseReady = () => {
    if (!release) return false;
    const current = lstatSync(release.file, { throwIfNoEntry: false });
    const ready = Boolean(current?.isFile() && current.size === release.size && current.mtimeMs === release.mtime);
    if (!ready && !releaseRejected) logger.error('Verified company distribution is unavailable', { code: 'release-changed-or-missing' });
    releaseRejected = !ready;
    return ready;
  };
  const limit = (scope, maximum, window) => (req, res, next) => {
    const tick = Date.now();
    for (const [key, value] of buckets) if (value.until <= tick) buckets.delete(key);
    const id = `${scope}:${req.ip}`, previous = buckets.get(id);
    if ((!previous && buckets.size >= 4096) || (previous && previous.count >= maximum)) {
      return res.set('Retry-After', String(Math.ceil((previous ? previous.until - tick : window) / 1000))).status(429)
        .json({ error: 'This request is temporarily rate-limited. Please try again later.' });
    }
    buckets.set(id, { count: (previous?.count || 0) + 1, until: previous?.until || tick + window });
    next();
  };
  const providerOnly = (req, res, next) => store.edition === 'provider' ? next() : res.status(404).json({ error: 'Provider endpoint not found.' });
  const accessLogAdministrator = (req, res, next) => req.portalUser?.superadmin ? next()
    : res.status(403).json({ error: 'Only the provider superadmin can view access logs.' });
  const validId = (req, res, next) => idPattern.test(req.params.id) ? next() : res.status(400).json({ error: 'Invalid installation ID.' });
  const reportToken = req => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '');
    return match?.[1] || '';
  };
  const userPassword = async fn => {
    if (activeHashes >= 2) throw controlError('Account password generation is temporarily limited.', 429);
    activeHashes++;
    try { const password = `${secret()}!aA7`; return await fn(password, await hashPortalPassword(password)); }
    finally { activeHashes--; }
  };
  return {
    publicConfiguration: () => ({ downloadsAvailable: releaseReady(), applicationsAvailable: store.edition === 'provider',
      approvalRequired: false, defaultLanguage: env.PORTAL_DEFAULT_LANGUAGE || 'en', license: fleet.licenseStatus(),
      ...(visits ? { accessLogging: { enabled: true, retentionDays: accessLogPolicy.retentionDays, maxRecords: accessLogPolicy.maxRecords } } : {}),
      ...(store.edition === 'provider' ? { licenseIssuerPublicKey: store.licensePublicKey } : {}), reportingPolicy }),
    installPublic(router) {
      router.post('/api/control/applications', providerOnly, auth.csrf, limit('apply', 10, 3600000), asyncRoute(async (req, res) => {
        const application = companyApplication(req.body);
        if (!releaseReady()) throw controlError('The verified installer is temporarily unavailable. Your form has not been submitted; keep your details and retry.', 503);
        const result = store.submitApplication(application, companyBundle(url), release.version);
        res.status(201).json({ applicationId: result.id, downloadKey: result.downloadKey, approvalStatus: 'approved', licenseEnabled: true,
          downloadPath: `${env.BASE_PATH || ''}/download/#${result.id}.${result.downloadKey}` });
      }));
      router.get('/api/control/downloads/:id', providerOnly, validId, limit('download', 30, 60000), (req, res) => {
        const { bundle, application } = store.receipt(req.params.id, req.get('x-download-key'));
        res.json({ companyName: application.companyName, approvalStatus: application.approvalStatus,
          submittedAt: application.submittedAt, reviewedAt: application.reviewedAt, reviewNote: application.reviewNote,
          expiresAt: application.expiresAt, ...(bundle ? { activationCode: bundle.activationCode } : {}),
          version: application.version, downloadCount: application.downloadCount, reportingEnabled: application.reportingEnabled,
          language: application.language, licenseEnabled: application.licenseEnabled, licenseReason: application.licenseReason });
      });
      router.get('/api/control/downloads/:id/package', providerOnly, validId, limit('package', 10, 60000), (req, res, next) => {
        const { bundle, application } = store.download(req.params.id, req.get('x-download-key'));
        if (Object.keys(req.query).some(key => key !== 'language')
          || (req.query.language !== undefined && !['en', 'zh', 'zh-CN'].includes(req.query.language))) throw controlError('Select a supported document language.');
        const language = req.query.language || application.language;
        const text = (english, traditional) => packageText(language, english, traditional);
        if (!releaseReady() || release.version !== application.version) throw controlError('This compiled version is no longer staged. Contact the provider.', 503);
        if (activeDownloads >= 2) throw controlError('Downloads are temporarily busy. Please retry.', 429);
        const deploymentAssets = readCompanyDeploymentAssets();
        activeDownloads++;
        const archive = new yazl.ZipFile(), software = createReadStream(release.file);
        let finished = false, released = false;
        const cleanup = () => {
          if (!released) { released = true; activeDownloads--; }
          software.destroy(); archive.outputStream.destroy();
        };
        const failure = error => { cleanup(); next(error); };
        software.on('error', failure); archive.outputStream.on('error', failure);
        res.on('close', cleanup);
        res.on('finish', () => {
          if (!finished && res.statusCode === 200) {
            finished = true;
            try { store.downloadFinished(application.id); }
            catch (error) { logger.error('Completed download audit failed', { code: error.code || error.name }); }
          }
          cleanup();
        });
        archive.addReadStream(software, release.filename, { compress: false, mode: 0o100600 });
        archive.addBuffer(Buffer.from(installGuide(release.filename, application.id, language)), 'install-guide.txt', { mode: 0o100600 });
        archive.addBuffer(Buffer.from(JSON.stringify(bootstrapDocument(bundle, application.reportingEnabled, language), null, 2)), 'company-bootstrap.json', { mode: 0o100600 });
        archive.addBuffer(Buffer.from(text(`Username: ${bundle.username}\nTemporary password: ${bundle.temporaryPassword}\nChange this password at first sign-in. Keep this file private and remove it after rotation.\n`,
          `使用者名稱：${bundle.username}\n臨時密碼：${bundle.temporaryPassword}\n首次登入必須更改密碼。請保密，改密碼後刪除此檔。\n`)),
          'superadmin-credentials.txt', { mode: 0o100600 });
        archive.addBuffer(Buffer.from(text(`Company installation: ${application.id}\nActivation code: ${bundle.activationCode}\n32 characters: four groups of eight, joined with three hyphens.\nOne installation only. The provider can disable this license. Keep this code private.\n`,
          `公司安裝：${application.id}\n啟用碼：${bundle.activationCode}\n32 字元，每組八字元，共四組，以三個 - 連接。\n只限一套安裝，提供者可停用授權，請妥善保密。\n`)),
          'activation-code.txt', { mode: 0o100600 });
        for (const asset of deploymentAssets) {
          archive.addBuffer(asset.bytes, asset.name, { mode: 0o100600 });
        }
        res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Type': 'application/zip' });
        res.attachment(`control-tower-${application.id}.zip`);
        archive.outputStream.pipe(res); archive.end();
      });
      for (const endpoint of ['activate', 'heartbeat', 'consent', 'license']) {
        router.post(`/api/fleet/:id/${endpoint}`, providerOnly, validId, limit('fleet', 120, 60000), (req, res) => {
          if (!req.is('application/json')) throw controlError('A JSON installation request is required.');
          if (endpoint === 'activate') {
            const body = exactObject(req.body, ['activationCode', 'instanceNonce', 'version']);
            if (typeof body.activationCode !== 'string' || body.activationCode.length > 35) throw controlError('Use four groups of eight activation characters.');
            return res.json(store.activate(req.params.id, body.activationCode.toUpperCase(), body.instanceNonce, body.version));
          }
          if (endpoint === 'license') {
            const body = exactObject(req.body, ['instanceNonce', 'version', 'challenge']);
            return res.json(store.validateLicense(req.params.id, reportToken(req), body));
          }
          if (endpoint === 'consent') {
            const body = exactObject(req.body, ['instanceNonce', 'enabled', 'policy', 'sequence']);
            if (typeof body.enabled !== 'boolean' || body.policy !== reportingPolicy
              || !Number.isSafeInteger(body.sequence) || body.sequence < 1) throw controlError('An explicit reporting consent choice and sequence are required.');
            return res.json(store.reportingConsent(req.params.id, reportToken(req), body));
          }
          const body = exactObject(req.body, ['instanceNonce', 'sequence', 'version', 'serviceSeconds', 'activeSeconds', 'features', 'resources']);
          if (!secretPattern.test(body.instanceNonce || '') || !versionPattern.test(body.version || '')
            || !Number.isSafeInteger(body.sequence) || body.sequence < 1
            || !Number.isSafeInteger(body.serviceSeconds) || body.serviceSeconds < 0 || body.serviceSeconds > 1e12
            || !Number.isSafeInteger(body.activeSeconds) || body.activeSeconds < 0 || body.activeSeconds > body.serviceSeconds + 60) throw controlError('Invalid installation counters.');
          exactObject(body.features, ['azureConfigured', 'fabricConfigured', 'alertsConfigured', 'backgroundMonitoring']);
          if (Object.keys(body.features).length !== 4 || Object.values(body.features).some(value => typeof value !== 'boolean')) throw controlError('Invalid feature status flags.');
          if (body.resources !== null) {
            exactObject(body.resources, ['observedAt', 'subscriptionObservedAt', 'resourceObservedAt', 'scope', 'subscriptions', 'enabledSubscriptions', 'resources', 'provisionedResources', 'unknownResources']);
            if (typeof body.resources.observedAt !== 'string' || !Number.isFinite(Date.parse(body.resources.observedAt))
              || ['subscriptionObservedAt', 'resourceObservedAt'].some(name => body.resources[name] !== null
                && (typeof body.resources[name] !== 'string' || !Number.isFinite(Date.parse(body.resources[name]))))
              || !['authorized-inventory', 'selected-subscription', 'accessible-tenant'].includes(body.resources.scope)
              || ['subscriptions', 'enabledSubscriptions', 'resources', 'provisionedResources', 'unknownResources'].some(name =>
                body.resources[name] !== null && (!Number.isSafeInteger(body.resources[name]) || body.resources[name] < 0 || body.resources[name] > 1e6))) {
              throw controlError('Invalid aggregate resource observations.');
            }
            if ((body.resources.enabledSubscriptions !== null && (body.resources.subscriptions === null || body.resources.enabledSubscriptions > body.resources.subscriptions))
              || (body.resources.provisionedResources !== null && (body.resources.resources === null || body.resources.provisionedResources > body.resources.resources))
              || (body.resources.unknownResources !== null && (body.resources.resources === null || body.resources.unknownResources > body.resources.resources))) {
              throw controlError('Resource-state counts exceed the observed inventory.');
            }
          }
          res.json(store.report(req.params.id, reportToken(req), body));
        });
      }
    },
    installPrivate(router) {
      router.get('/api/control/access-logs', auth.permit('access.view'), providerOnly, accessLogAdministrator, (req, res) => {
        if (!visits) throw controlError('Access logging is not available on this installation.', 503);
        res.json(visits.list(accessLogQuery(req.query)));
      });
      router.post('/api/control/access-logs/geolocation/refresh', auth.permit('access.view'), auth.csrf, providerOnly,
        accessLogAdministrator, limit('geolocation-refresh', 2, 60000), asyncRoute(async (req, res) => {
          exactObject(req.body, []);
          if (!visits) throw controlError('Access logging is not available on this installation.', 503);
          const geolocation = await visits.refreshGeolocation();
          if (geolocation.state !== 'ready') throw controlError('The local IP location database could not be loaded.', 503);
          res.json({ geolocation });
        }));
      router.post('/api/control/access-logs/navigation', auth.permit(), auth.csrf, providerOnly,
        limit('page-navigation', 120, 60000), (req, res) => {
          const body = exactObject(req.body, ['page', 'section', 'workspaceSource']);
          const sections = body.page === 'dashboard' ? dashboardSections : body.page === 'admin' ? administrationSections : [];
          if (!sections.includes(body.section) || (body.workspaceSource !== undefined && !['demo', 'live'].includes(body.workspaceSource))
            || (body.page === 'admin' && body.workspaceSource !== undefined)) throw controlError('Select a valid page navigation.');
          const required = body.page === 'dashboard' ? 'consumption.view'
            : body.section === 'companies' ? 'fleet.view' : body.section === 'installation' ? 'installation.view' : 'access.view';
          if (!req.portalUser.permissions.includes(required) || (body.section === 'visits' && !req.portalUser.superadmin)
            || (body.section === 'alerts' && !req.portalUser.permissions.includes('alerts.view'))) {
            throw controlError('Your role does not allow this module action.', 403);
          }
          if (!visits || !visits.navigation(req, body)) throw controlError('Page view logging could not be confirmed. Refresh and retry.', 503);
          res.status(202).json({ recorded: true });
        });
      router.get('/api/control/access', auth.permit('access.view'), (req, res) => res.json({
        users: store.listUsers(), roles: store.listRoles(), permissions: store.availablePermissions, permissionDependencies: permissions,
      }));
      router.get('/api/control/audit', auth.permit('access.view'), (req, res) => res.json({ events: store.audit() }));
      router.post('/api/control/users', auth.permit('access.edit'), auth.csrf, asyncRoute(async (req, res) => {
        const body = exactObject(req.body, ['username', 'roleIds']);
        await userPassword(async (temporaryPassword, hash) => {
          const user = store.createUser(req.portalUser, body, hash);
          res.status(201).json({ user, temporaryPassword });
        });
      }));
      router.put('/api/control/users/:id', auth.permit('access.edit'), auth.csrf, (req, res) => {
        const body = exactObject(req.body, ['enabled', 'roleIds']);
        res.json({ user: store.updateUser(req.portalUser, req.params.id, body) });
      });
      router.post('/api/control/users/:id/reset-password', auth.permit('access.edit'), auth.csrf, asyncRoute(async (req, res) => {
        exactObject(req.body, []);
        await userPassword(async (temporaryPassword, hash) => {
          store.resetPassword(req.portalUser, req.params.id, hash);
          res.json({ temporaryPassword });
        });
      }));
      router.post('/api/control/roles', auth.permit('access.edit'), auth.csrf, (req, res) => {
        const body = exactObject(req.body, ['name', 'permissions']);
        res.status(201).json({ role: store.createRole(req.portalUser, body) });
      });
      router.put('/api/control/roles/:id', auth.permit('access.edit'), auth.csrf, (req, res) => {
        const body = exactObject(req.body, ['name', 'permissions']);
        res.json({ role: store.updateRole(req.portalUser, req.params.id, body) });
      });
      router.get('/api/control/applications', auth.permit('fleet.view'), providerOnly, (req, res) => {
        if (Object.keys(req.query).some(name => name !== 'page')) throw controlError('Unsupported company-list filter.');
        const page = Number(req.query.page ?? 1);
        if (!Number.isSafeInteger(page) || page < 1 || page > 1e6) throw controlError('Select a valid company-list page.');
        res.json({ ...store.applications(page), downloadsAvailable: releaseReady() });
      });
      router.post('/api/control/applications/:id/revoke', auth.permit('fleet.edit'), auth.csrf, providerOnly, validId, (req, res) => {
        exactObject(req.body, []); store.revoke(req.portalUser, req.params.id); res.json({ revoked: true });
      });
      router.post('/api/control/applications/:id/license', auth.permit('fleet.edit'), auth.csrf, providerOnly, validId, (req, res) => {
        const body = exactObject(req.body, ['enabled', 'reason']);
        res.json({ application: store.setLicense(req.portalUser, req.params.id, body.enabled, body.reason ?? '') });
      });
      router.post('/api/control/applications/:id/approve', auth.permit('fleet.edit'), auth.csrf, providerOnly, validId, (req, res) => {
        exactObject(req.body, []);
        if (!releaseReady()) throw controlError('A verified compiled installer must be staged before approval. The application remains pending.', 503);
        res.json({ application: store.approve(req.portalUser, req.params.id, companyBundle(url, req.params.id), release.version) });
      });
      router.post('/api/control/applications/:id/reject', auth.permit('fleet.edit'), auth.csrf, providerOnly, validId, (req, res) => {
        const body = exactObject(req.body, ['note']);
        res.json({ application: store.reject(req.portalUser, req.params.id, body.note ?? '') });
      });
      router.get('/api/control/installation', auth.permit('installation.view'), (req, res) => res.json({
        configured: Boolean(store.localInstallation()), installation: store.localInstallation(),
        intervalSeconds: 300, policy: reportingPolicy,
      }));
      router.post('/api/control/installation/activate', auth.permit('installation.edit'), auth.csrf, asyncRoute(async (req, res) => {
        exactObject(req.body, ['activationCode']);
        res.json({ installation: await fleet.activate(req.body.activationCode) });
      }));
      router.post('/api/control/installation/license', auth.permit('installation.view'), auth.csrf, asyncRoute(async (req, res) => {
        exactObject(req.body, []); res.json({ license: await fleet.checkLicense() });
      }));
      router.put('/api/control/installation/reporting', auth.permit('installation.edit'), auth.csrf, asyncRoute(async (req, res) => {
        exactObject(req.body, ['enabled', 'policy']);
        if (typeof req.body.enabled !== 'boolean' || req.body.policy !== reportingPolicy) throw controlError('Choose reporting consent explicitly.');
        res.json({ installation: await fleet.consent(req.body.enabled) });
      }));
      router.post('/api/portal/activity', auth.permit(), auth.csrf, (req, res) => {
        exactObject(req.body, []); fleet.activity(); res.json({ recorded: true });
      });
    },
  };
}
