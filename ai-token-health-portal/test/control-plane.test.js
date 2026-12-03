import test from 'node:test';
import { COMPANY_DEPLOYMENT_ASSETS, readCompanyDeploymentAssets } from '../deployment-assets.js';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createApp } from '../server.js';
import { hashPortalPassword } from '../portal-auth.js';
import { activationCode, codePattern, createControlStore, reportingPolicy, secret } from '../control-store.js';
import { bootstrapDocument, bootstrapEnvironment, companyBundle } from '../company-bootstrap.js';
import { createFleetClient } from '../fleet-client.js';

const initialPassword = 'Control-test-only-initial-password!';
const passwordHash = await hashPortalPassword(initialPassword);
const quiet = { error() {}, warn() {} };
const env = { PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'admin', PORTAL_LOGIN_PASSWORD_HASH: passwordHash };
const form = { companyName: 'Fixture Company', location: 'Hong Kong', useCase: 'Synthetic test workload\nNo customer data',
  startAt: '2026-11-20T02:00:00.000Z', contactName: 'Fixture Contact', contactEmail: 'test@example.invalid',
  telemetryConsent: true, policy: reportingPolicy };
const headers = origin => ({ Origin: origin, 'Content-Type': 'application/json', 'X-Portal-Request': '1' });
const cookie = response => response.headers.getSetCookie().find(value => value.includes('aict-portal-session=')).split(';')[0];
const providerStore = options => createControlStore({ filename: ':memory:', edition: 'provider',
  bootstrap: { username: 'admin', passwordHash }, ...options });
const zipEntries = bytes => {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0);
  const count = bytes.readUInt16LE(end + 10), entries = new Map();
  let cursor = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(cursor), 0x02014b50);
    const compression = bytes.readUInt16LE(cursor + 10), size = bytes.readUInt32LE(cursor + 20);
    const nameLength = bytes.readUInt16LE(cursor + 28), extraLength = bytes.readUInt16LE(cursor + 30), commentLength = bytes.readUInt16LE(cursor + 32);
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8'), offset = bytes.readUInt32LE(cursor + 42);
    assert.equal(bytes.readUInt32LE(offset), 0x04034b50);
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    const compressed = bytes.subarray(start, start + size);
    entries.set(name, compression === 0 ? compressed : inflateRawSync(compressed));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

test('workstation Fabric asset catalog is an explicit public whitelist, never state/tfvars/cache/certificate/token files', () => {
  const names = [
    '.gitignore', '.terraform.lock.hcl', 'backend.tf', 'main.tf', 'outputs.tf',
    'variables.tf', 'versions.tf', 'Deploy-Fabric.ps1', 'README.md',
    'RUNTIME-SQL.md', 'runtime-grants.sql', 'fabric-postprovision.schema.json',
    'MIRROR-READINESS.md', 'alerts.sql', 'consumption-analysis.py',
    'Connect-FabricRuntime.ps1', 'Connect-FabricRuntime.sh', 'fabric-runtime.schema.json',
    'business-configuration.sql'
  ].map(name => `fabric-deployment/${name}`).sort();
  assert.deepEqual(COMPANY_DEPLOYMENT_ASSETS.map(asset => asset.name).sort(), names);
  assert.deepEqual(readCompanyDeploymentAssets().map(asset => asset.name).sort(), names);
  assert.ok(COMPANY_DEPLOYMENT_ASSETS.every(asset =>
    !/\.tfvars|\.tfstate|\.tfplan|\.pem|\.key|\.pfx|\.state\/|\.terraform\//i.test(asset.name)));
});

async function serve(t, options = {}) {
  const store = options.controlStore || providerStore();
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-control-fixture-'));
  const file = path.join(directory, 'fixture.run');
  writeFileSync(file, 'fixture executable bytes; not a real Linux release');
  const stat = statSync(file);
  const releaseFixture = { file, filename: 'ai-consumption-control-tower-v1.1.0-linux-x64.run', version: '1.1.0', size: stat.size, mtime: stat.mtimeMs };
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const app = createApp({ releaseFixture, logger: quiet, ...options,
    env: { ...env, AZURE_PORTAL_ORIGIN: origin, ...options.env }, controlStore: store });
  server.on('request', app);
  const call = (route, body, accountCookie, method = 'POST') => fetch(`${origin}${route}`, body ? {
    method, headers: { ...headers(origin), ...(accountCookie ? { Cookie: accountCookie } : {}) },
    body: JSON.stringify(body),
  } : { headers: accountCookie ? { Cookie: accountCookie } : {} });
  const login = async (username = 'admin', password = initialPassword) => {
    const response = await call('/api/portal/login', { username, password });
    assert.equal(response.status, 200, await response.clone().text());
    return { cookie: cookie(response), body: await response.json() };
  };
  const approve = async application => {
    const admin = await login();
    const response = await call(`/api/control/applications/${application.applicationId}/approve`, {}, admin.cookie);
    assert.equal(response.status, 200, await response.clone().text());
    const receipt = await fetch(`${origin}/api/control/downloads/${application.applicationId}`, { headers: { 'X-Download-Key': application.downloadKey } });
    assert.equal(receipt.status, 200);
    return { ...application, ...(await receipt.json()) };
  };
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    app.locals.stopAlertWorker(); app.locals.stopControlPlane();
    rmSync(directory, { recursive: true });
  });
  return { app, store, call, login, approve, origin, releaseFixture };
}

test('company activation codes contain exactly 32 random hex characters in four groups of eight', () => {
  const codes = Array.from({ length: 1000 }, activationCode);
  assert.equal(new Set(codes).size, 1000);
  for (const code of codes) {
    assert.match(code, codePattern); assert.equal(code.length, 35);
    assert.equal(code.replaceAll('-', '').length, 32);
    assert.deepEqual(code.split('-').map(part => part.length), [8, 8, 8, 8]);
  }
});

test('provider homepage is public, while dashboard, accounts and private APIs remain protected', async t => {
  const { call, origin } = await serve(t);
  assert.equal((await fetch(origin + '/')).status, 200);
  assert.equal((await fetch(origin + '/download/')).status, 200);
  const canonical = await fetch(origin + '/download', { redirect: 'manual' });
  assert.equal(canonical.status, 308); assert.equal(canonical.headers.get('location'), '/download/');
  for (const route of ['/api/config', '/api/demo/dashboard', '/api/azure/session', '/api/control/access', '/api/control/applications']) {
    assert.equal((await call(route)).status, 401, route);
  }
  for (const route of ['/admin/', '/account/', '/dashboard/', '/live/']) {
    assert.equal((await fetch(origin + route, { redirect: 'manual' })).status, 303, route);
  }
  const session = await (await call('/api/portal/session')).json();
  assert.equal(session.accessControl, true); assert.equal(session.user, null); assert.equal(session.downloadsAvailable, true);
  assert.equal(JSON.stringify(session).includes(passwordHash), false);
});

test('applications require exact input, same-origin JSON and explicit consent; unavailable packages do not create false grants', async t => {
  const { call, origin, store } = await serve(t);
  for (const change of [{ companyName: '' }, { telemetryConsent: undefined }, { policy: 'unexpected' }, { startAt: 'invalid' },
    { contactEmail: 'invalid' }, { azureToken: 'never-accept' }, { startAt: [] }]) {
    assert.equal((await call('/api/control/applications', { ...form, ...change })).status, 400);
  }
  assert.equal((await fetch(origin + '/api/control/applications', { method: 'POST',
    headers: { ...headers(origin), Origin: 'https://other.invalid' }, body: JSON.stringify(form) })).status, 403);
  assert.equal(store.applications().total, 0);
  const unavailable = await serve(t, { releaseFixture: null });
  const response = await unavailable.call('/api/control/applications', form);
  assert.equal(response.status, 503);
  assert.equal(unavailable.store.applications().total, 0);
});

test('a missing or changed distribution blocks submission instead of promising immediate delivery', async t => {
  for (const change of ['missing', 'changed']) {
    const { call, store, releaseFixture } = await serve(t);
    if (change === 'missing') rmSync(releaseFixture.file);
    else writeFileSync(releaseFixture.file, 'unexpected replacement release');
    assert.equal((await (await call('/api/portal/session')).json()).downloadsAvailable, false);
    const pending = await call('/api/control/applications', form);
    assert.equal(pending.status, 503);
    assert.equal(store.applications().total, 0);
  }
});

test('submission immediately issues a private package; only a fleet editor can disable and re-enable its license', async t => {
  let tick = Date.parse('2026-11-16T10:00:00Z');
  const { call, origin, store, login } = await serve(t, { controlStore: providerStore({ clock: () => tick }) });
  const application = await (await call('/api/control/applications', form)).json();
  const route = `/api/control/applications/${application.applicationId}`;
  const receipt = () => fetch(`${origin}/api/control/downloads/${application.applicationId}`, { headers: { 'X-Download-Key': application.downloadKey } });
  const packageResponse = () => fetch(`${origin}/api/control/downloads/${application.applicationId}/package`, { headers: { 'X-Download-Key': application.downloadKey } });
  const issued = await (await receipt()).json();
  assert.equal(issued.approvalStatus, 'approved'); assert.match(issued.activationCode, codePattern);
  assert.equal(issued.licenseEnabled, true);
  assert.equal(issued.reviewedAt, null);
  assert.equal(issued.expiresAt, new Date(tick + 7 * 86400000).toISOString());
  const immediate = await packageResponse(); assert.equal(immediate.status, 200); await immediate.arrayBuffer();
  assert.equal((await call(route + '/license', { enabled: false })).status, 401);
  const root = store.userByName('admin');
  const role = store.createRole(root, { name: 'Fleet read only', permissions: ['fleet.view'] });
  const viewer = store.createUser(root, { username: 'fleet-reader', roleIds: [role.id] }, passwordHash);
  store.changePassword(viewer.id, passwordHash);
  const readOnly = await login('fleet-reader');
  assert.equal((await call('/api/control/applications', undefined, readOnly.cookie)).status, 200);
  assert.equal((await call(route + '/license', { enabled: false }, readOnly.cookie)).status, 403);
  assert.equal(store.applications().summary.pending, 0);
  const admin = await login();
  assert.equal((await call(route + '/license', { enabled: 'false' }, admin.cookie)).status, 400);
  assert.equal((await fetch(origin + route + '/license', { method: 'POST', headers: { ...headers(origin), Cookie: admin.cookie, Origin: 'https://other.invalid' }, body: '{"enabled":false}' })).status, 403);
  const disabled = await call(route + '/license', { enabled: false, reason: 'Provide more evidence.' }, admin.cookie);
  assert.equal(disabled.status, 200); assert.equal((await disabled.json()).application.licenseEnabled, false);
  const stillDownloadable = await packageResponse(); assert.equal(stillDownloadable.status, 200); await stillDownloadable.arrayBuffer();
  assert.equal((await call(`/api/fleet/${application.applicationId}/activate`,
    { activationCode: issued.activationCode, instanceNonce: secret(), version: '1.5.0' })).status, 403);
  assert.equal((await call(route + '/license', { enabled: true }, admin.cookie)).status, 200);
  assert.equal((await (await receipt()).json()).activationCode, issued.activationCode);
  assert.equal(store.audit().filter(event => event.action === 'license.disabled').length, 1);
  assert.equal(store.audit().filter(event => event.action === 'license.enabled').length, 1);
  tick = Date.parse(issued.expiresAt);
  assert.equal((await packageResponse()).status, 410);
});

test('rejected and revoked applications never receive company downloads, credentials or activation grants', async t => {
  const { call, origin, store, login } = await serve(t);
  const admin = await login(), legacy = store.submitApplication(form);
  const application = { applicationId: legacy.id, downloadKey: legacy.downloadKey };
  const route = `/api/control/applications/${application.applicationId}`;
  assert.equal((await call(route + '/reject', { note: 'x'.repeat(501) }, admin.cookie)).status, 400);
  assert.equal((await call(route + '/reject', { note: 'Please clarify the intended AI workload.' }, admin.cookie)).status, 200);
  const receipt = await (await fetch(`${origin}/api/control/downloads/${application.applicationId}`, { headers: { 'X-Download-Key': application.downloadKey } })).json();
  assert.equal(receipt.approvalStatus, 'rejected'); assert.equal(receipt.activationCode, undefined);
  assert.equal(receipt.reviewNote, 'Please clarify the intended AI workload.');
  assert.equal((await fetch(`${origin}/api/control/downloads/${application.applicationId}/package`, { headers: { 'X-Download-Key': application.downloadKey } })).status, 403);
  assert.equal((await call(route + '/approve', {}, admin.cookie)).status, 409);
  assert.equal((await call(`/api/fleet/${application.applicationId}/activate`, { activationCode: activationCode(), instanceNonce: secret(), version: '1.1.0' })).status, 401);
  const pending = await (await call('/api/control/applications', form)).json();
  const revokedRoute = `/api/control/applications/${pending.applicationId}`;
  assert.equal((await call(revokedRoute + '/revoke', {}, admin.cookie)).status, 200);
  assert.equal((await call(revokedRoute + '/approve', {}, admin.cookie)).status, 410);
  assert.equal((await call(revokedRoute + '/reject', {}, admin.cookie)).status, 410);
  assert.equal(store.applications().summary.pending, 0);
  assert.equal(store.applications().summary.downloads, 0);
});

test('approval migration preserves activated identities and requires new review for all unactivated legacy grants', t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-approval-migration-')), filename = path.join(directory, 'portal.sqlite');
  t.after(() => rmSync(directory, { recursive: true }));
  let store = providerStore({ filename });
  const admin = store.userByName('admin'), pending = store.submitApplication(form), active = store.submitApplication(form);
  const oldBundle = companyBundle('https://provider.example', pending.id), activeBundle = companyBundle('https://provider.example', active.id);
  store.approve(admin, pending.id, oldBundle, '1.1.0');
  store.approve(admin, active.id, activeBundle, '1.1.0');
  const nonce = secret(), activated = store.activate(active.id, activeBundle.activationCode, nonce, '1.1.0');
  store.close();
  const legacy = new DatabaseSync(filename);
  legacy.exec(`ALTER TABLE applications DROP COLUMN review_note;
    ALTER TABLE applications DROP COLUMN reviewed_by;
    ALTER TABLE applications DROP COLUMN reviewed_at;
    ALTER TABLE applications DROP COLUMN approval_status;
    PRAGMA user_version=1;`);
  legacy.close();
  store = providerStore({ filename });
  assert.equal(store.receipt(pending.id, pending.downloadKey).application.approvalStatus, 'pending');
  assert.equal(store.receipt(pending.id, pending.downloadKey).bundle, null);
  assert.throws(() => store.download(pending.id, pending.downloadKey), /awaiting administrator approval/);
  assert.throws(() => store.activate(pending.id, oldBundle.activationCode, secret(), '1.1.0'), /unapproved/);
  const existing = store.activate(active.id, activeBundle.activationCode, nonce, '1.1.0');
  assert.equal(existing.credential, activated.credential);
  const newBundle = companyBundle('https://provider.example', pending.id);
  store.approve(store.userByName('admin'), pending.id, newBundle, '1.1.0');
  assert.equal(store.download(pending.id, pending.downloadKey).bundle.activationCode, newBundle.activationCode);
  assert.equal(store.audit().filter(event => event.action === 'applications.approval_required_for_unactivated').length, 1);
  store.close();
  store = providerStore({ filename });
  assert.equal(store.receipt(pending.id, pending.downloadKey).application.approvalStatus, 'approved');
  assert.equal(store.audit().filter(event => event.action === 'applications.approval_required_for_unactivated').length, 1);
  store.close();
});

test('company ZIP retains private root files and exposes exact whitelisted Fabric deployment files on the workstation', async t => {
  const { call, approve, origin, store, releaseFixture } = await serve(t);
  const response = await call('/api/control/applications', form);
  assert.equal(response.status, 201);
  const pending = await response.json();
  assert.equal(pending.approvalStatus, 'approved'); assert.equal(pending.activationCode, undefined);
  const result = await approve(pending);
  assert.match(result.activationCode, codePattern); assert.ok(result.downloadPath.includes('#')); assert.ok(!result.downloadPath.includes('?'));
  const wrong = await fetch(`${origin}/api/control/downloads/${result.applicationId}`, { headers: { 'X-Download-Key': secret() } });
  assert.equal(wrong.status, 404);
  const download = await fetch(`${origin}/api/control/downloads/${result.applicationId}/package`, { headers: { 'X-Download-Key': result.downloadKey } });
  assert.equal(download.status, 200); assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.match(download.headers.get('content-disposition'), /\.zip/);
  const entries = zipEntries(Buffer.from(await download.arrayBuffer()));
  assert.deepEqual([...entries.keys()].sort(), ['activation-code.txt', releaseFixture.filename,
    'company-bootstrap.json', 'install-guide.txt', 'superadmin-credentials.txt',
    ...COMPANY_DEPLOYMENT_ASSETS.map(asset => asset.name)].sort());
  for (const asset of readCompanyDeploymentAssets()) {
    assert.deepEqual(entries.get(asset.name), asset.bytes);
  }
  assert.deepEqual(entries.get(releaseFixture.filename), readFileSync(releaseFixture.file));
  const guide = entries.get('install-guide.txt').toString();
  assert.ok(guide.includes('No purchased domain or website SSL certificate is required.'));
  assert.ok(guide.includes('DNS name label'));
  assert.ok(guide.includes('TCP 80 and 443'));
  assert.ok(guide.includes(`sudo bash ${releaseFixture.filename} --bootstrap company-bootstrap.json`));
  assert.ok(guide.includes('Caddy automatically obtains and renews a publicly trusted HTTPS certificate.'));
  assert.ok(guide.includes('fabric-deployment/README.md'));
  assert.ok(guide.includes('run Deploy-Fabric.ps1 from that folder'));
  assert.ok(!guide.includes('--domain YOUR_DNS_NAME'));
  const bootstrap = JSON.parse(entries.get('company-bootstrap.json'));
  assert.equal(bootstrap.username, 'superadmin'); assert.equal(bootstrap.installationId, result.applicationId);
  assert.equal(bootstrap.telemetryConsent, true);
  assert.ok(bootstrap.temporaryPassword.length >= 12);
  assert.ok(entries.get('superadmin-credentials.txt').toString().includes(bootstrap.temporaryPassword));
  assert.ok(entries.get('activation-code.txt').toString().includes(result.activationCode));
  assert.ok(!JSON.stringify(bootstrap).includes(initialPassword));
  assert.ok(!JSON.stringify(bootstrap).includes(result.activationCode));
  assert.equal(store.applications().items[0].downloadCount, 1);
  const another = await approve(await (await call('/api/control/applications', { ...form, companyName: 'Other fixture' })).json());
  assert.notEqual(result.activationCode, another.activationCode);
  assert.equal((await fetch(`${origin}/api/control/downloads/${another.applicationId}`, { headers: { 'X-Download-Key': result.downloadKey } })).status, 404);
});

test('additive schema rollback and re-upgrade never re-enable a disabled license', t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-license-migration-'));
  const filename = path.join(directory, 'portal.sqlite');
  let store = providerStore({ filename });
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const bundle = companyBundle('https://provider.example');
  const application = store.submitApplication(form, bundle, '1.5.0');
  store.setLicense(store.userByName('admin'), application.id, false, 'Evidence required.');
  store.close();
  const database = new DatabaseSync(filename);
  database.exec('PRAGMA user_version=2');
  database.close();
  store = providerStore({ filename });
  assert.equal(store.receipt(application.id, application.downloadKey).application.licenseEnabled, false);
  assert.equal(store.receipt(application.id, application.downloadKey).application.licenseReason, 'Evidence required.');
});

test('activation binds one code to one instance, erases downloadable initial credentials and separates reporting credentials', async t => {
  const { call, approve, store } = await serve(t);
  const application = await approve(await (await call('/api/control/applications', form)).json());
  const nonce = secret(), body = { activationCode: application.activationCode, instanceNonce: nonce, version: '1.1.0' };
  assert.equal((await call(`/api/fleet/${application.applicationId}/activate`, { ...body, activationCode: activationCode() })).status, 401);
  const first = await call(`/api/fleet/${application.applicationId}/activate`, body);
  assert.equal(first.status, 200); const activated = await first.json();
  assert.equal(activated.activated, true); assert.notEqual(activated.credential, application.downloadKey);
  const repeated = await (await call(`/api/fleet/${application.applicationId}/activate`, body)).json();
  assert.equal(repeated.credential, activated.credential);
  assert.equal((await call(`/api/fleet/${application.applicationId}/activate`, { ...body, instanceNonce: secret() })).status, 409);
  assert.throws(() => store.download(application.applicationId, application.downloadKey), /already activated/);
  const visible = JSON.stringify(store.applications());
  for (const confidential of [application.activationCode, application.downloadKey, activated.credential]) assert.ok(!visible.includes(confidential));
  assert.equal(store.applications().items[0].state, 'activated');
});

test('company ZIP localizes all human instructions and bootstrap defaults without changing secrets or binary bytes', async t => {
  const { call, origin, releaseFixture } = await serve(t);
  const request = await (await call('/api/control/applications', { ...form, language: 'zh' })).json();
  const key = { 'X-Download-Key': request.downloadKey };
  let originalCode, originalPassword;
  for (const [language, phrase, credentialLabel] of [['en', 'Company installation', 'Username:'],
    ['zh', '公司安裝手冊', '使用者名稱：'], ['zh-CN', '公司安装手册', '用户名：']]) {
    const response = await fetch(`${origin}/api/control/downloads/${request.applicationId}/package?language=${language}`, { headers: key });
    assert.equal(response.status, 200);
    const entries = zipEntries(Buffer.from(await response.arrayBuffer()));
    assert.equal(entries.size, 5 + COMPANY_DEPLOYMENT_ASSETS.length);
    assert.deepEqual(entries.get(releaseFixture.filename), readFileSync(releaseFixture.file));
    const document = JSON.parse(entries.get('company-bootstrap.json'));
    assert.equal(document.schema, 2); assert.equal(document.language, language);
    assert.match(await bootstrapEnvironment(document, false), new RegExp(`PORTAL_DEFAULT_LANGUAGE=${language}\\n`));
    assert.ok(entries.get('install-guide.txt').toString().includes(phrase));
    assert.ok(entries.get('install-guide.txt').toString().includes('fabric-deployment/README.md'));
    assert.ok(entries.has('fabric-deployment/Deploy-Fabric.ps1'));
    assert.ok(entries.get('superadmin-credentials.txt').toString().includes(credentialLabel));
    assert.ok(entries.get('install-guide.txt').toString().includes('90'));
    const code = entries.get('activation-code.txt').toString().match(codePattern)
      || entries.get('activation-code.txt').toString().match(/[A-F0-9]{8}(?:-[A-F0-9]{8}){3}/);
    assert.ok(code);
    if (originalCode) { assert.equal(code[0], originalCode); assert.equal(document.temporaryPassword, originalPassword); }
    originalCode = code[0]; originalPassword = document.temporaryPassword;
  }
  for (const query of ['language=fr', 'language=en&language=zh', 'language=__proto__', 'language[0]=en', 'unexpected=true']) {
    assert.equal((await fetch(`${origin}/api/control/downloads/${request.applicationId}/package?${query}`, { headers: key })).status, 400);
  }
});

test('heartbeat enforces per-installation authorization, consent, replay ordering and minimal data shape', async t => {
  let tick = Date.parse('2026-11-16T10:00:00Z');
  const { call, approve, origin, store } = await serve(t, { controlStore: providerStore({ clock: () => tick }), now: () => new Date(tick) });
  const appA = await approve(await (await call('/api/control/applications', form)).json());
  const appB = await approve(await (await call('/api/control/applications', { ...form, telemetryConsent: false })).json());
  const nonce = secret();
  const activated = await (await call(`/api/fleet/${appA.applicationId}/activate`, { activationCode: appA.activationCode, instanceNonce: nonce, version: '1.1.0' })).json();
  const body = { instanceNonce: nonce, sequence: 1, version: '1.1.0', serviceSeconds: 300, activeSeconds: 60,
    features: { azureConfigured: true, fabricConfigured: false, alertsConfigured: false, backgroundMonitoring: false },
    resources: { observedAt: new Date(tick).toISOString(), subscriptionObservedAt: new Date(tick).toISOString(), resourceObservedAt: null,
      scope: 'authorized-inventory', subscriptions: 2, enabledSubscriptions: 1, resources: null, provisionedResources: null, unknownResources: null } };
  const machine = (id, endpoint, values, credential = activated.credential) => fetch(`${origin}/api/fleet/${id}/${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` }, body: JSON.stringify(values),
  });
  assert.equal((await machine(appA.applicationId, 'heartbeat', body, secret())).status, 403);
  assert.equal((await machine(appB.applicationId, 'heartbeat', body)).status, 403);
  assert.equal((await machine(appA.applicationId, 'heartbeat', { ...body, instanceNonce: secret() })).status, 403);
  for (const change of [{ prompts: [] }, { features: { ...body.features, apiKey: 'never-accept' } }, { activeSeconds: 1000 },
    { resources: { ...body.resources, enabledSubscriptions: 3 } }, { resources: { ...body.resources, resourceIds: [] } }]) {
    assert.equal((await machine(appA.applicationId, 'heartbeat', { ...body, ...change })).status, 400);
  }
  const accepted = await machine(appA.applicationId, 'heartbeat', body);
  assert.equal(accepted.status, 200); assert.equal((await accepted.json()).sequence, 1);
  assert.equal((await machine(appA.applicationId, 'heartbeat', body)).status, 409);
  assert.equal((await machine(appA.applicationId, 'heartbeat', { ...body, sequence: 2, serviceSeconds: 299 })).status, 409);
  assert.equal(store.applications().items.find(item => item.id === appA.applicationId).resources.resources, null);
  assert.equal(store.applications().summary.online, 1);
  tick += 16 * 60000;
  const stale = store.applications().items.find(item => item.id === appA.applicationId);
  assert.equal(stale.state, 'stale'); assert.equal(stale.serviceSeconds, 300);
  assert.equal((await machine(appA.applicationId, 'consent', { instanceNonce: nonce, enabled: false, policy: reportingPolicy })).status, 400);
  assert.equal((await machine(appA.applicationId, 'consent', { instanceNonce: nonce, enabled: false, policy: reportingPolicy, sequence: 4 })).status, 200);
  assert.equal((await machine(appA.applicationId, 'consent', { instanceNonce: nonce, enabled: true, policy: reportingPolicy, sequence: 3 })).status, 409);
  assert.equal(store.applications().items.find(item => item.id === appA.applicationId).reportingEnabled, false);
  assert.equal((await machine(appA.applicationId, 'heartbeat', { ...body, sequence: 5 })).status, 403);
  const admin = await (await call('/api/portal/login', { username: 'admin', password: initialPassword })).headers.getSetCookie();
  const accountCookie = admin.find(value => value.includes('aict-portal-session=')).split(';')[0];
  assert.equal((await call(`/api/control/applications/${appA.applicationId}/revoke`, {}, accountCookie)).status, 200);
  assert.equal((await machine(appA.applicationId, 'consent', { instanceNonce: nonce, enabled: true, policy: reportingPolicy, sequence: 6 })).status, 403);
});

test('first-login rotation and module roles are enforced server-side without granting Azure/Fabric access', async t => {
  const { call, login } = await serve(t);
  const admin = await login();
  const created = await (await call('/api/control/users', { username: 'viewer', roleIds: ['viewer'] }, admin.cookie)).json();
  const temporary = await login('viewer', created.temporaryPassword);
  assert.equal(temporary.body.returnTo, '/account/'); assert.equal(temporary.body.mustChangePassword, true);
  for (const route of ['/api/demo/dashboard', '/api/control/access', '/api/azure/session']) assert.equal((await call(route, undefined, temporary.cookie)).status, 403);
  assert.equal((await call('/api/portal/password', { currentPassword: created.temporaryPassword, newPassword: created.temporaryPassword }, temporary.cookie)).status, 400);
  const newPassword = 'Viewer-fixture-only-changed-password!';
  const changed = await call('/api/portal/password', { currentPassword: created.temporaryPassword, newPassword }, temporary.cookie);
  assert.equal(changed.status, 200);
  const accountCookie = cookie(changed);
  assert.equal((await call('/api/demo/dashboard', undefined, temporary.cookie)).status, 401);
  assert.equal((await call('/api/demo/dashboard', undefined, accountCookie)).status, 200);
  assert.equal((await call('/api/demo/alerts', undefined, accountCookie)).status, 200);
  for (const route of ['/api/demo/export', '/api/control/access', '/api/control/applications', '/api/azure/export']) {
    assert.equal((await call(route, undefined, accountCookie)).status, 403, route);
  }
  for (const route of ['/api/demo/alerts/preview', '/api/azure/alerts', '/api/azure/alerts/preview', '/api/control/users', '/api/demo/assistant']) {
    assert.equal((await call(route, {}, accountCookie)).status, 403, route);
  }
  assert.equal((await call('/api/azure/subscriptions', undefined, accountCookie)).status, 401);
  assert.equal((await call('/api/live/dashboard', undefined, accountCookie)).status, 401);
  assert.equal((await call('/api/control/roles', { name: 'Invalid editor', permissions: ['alerts.edit'] }, admin.cookie)).status, 400);
  assert.equal((await call(`/api/control/users/${admin.body.id || 'missing'}`, { enabled: false, roleIds: [] }, admin.cookie)).status, 404);
});

test('role edits are re-evaluated for existing sessions; protected root and privilege escalation remain blocked', async t => {
  const { call, login, store } = await serve(t);
  const admin = await login();
  const role = await (await call('/api/control/roles', { name: 'Custom viewer', permissions: ['consumption.view'] }, admin.cookie)).json();
  const created = await (await call('/api/control/users', { username: 'limited', roleIds: [role.role.id] }, admin.cookie)).json();
  const temporary = await login('limited', created.temporaryPassword);
  const changed = await call('/api/portal/password', { currentPassword: created.temporaryPassword, newPassword: 'Limited-fixture-only-password!' }, temporary.cookie);
  const accountCookie = cookie(changed);
  assert.equal((await call('/api/demo/dashboard', undefined, accountCookie)).status, 200);
  assert.equal((await call(`/api/control/roles/${role.role.id}`, { name: 'Custom viewer', permissions: [] }, admin.cookie, 'PUT')).status, 200);
  assert.equal((await call('/api/demo/dashboard', undefined, accountCookie)).status, 403);
  const root = store.userByName('admin');
  assert.equal((await call(`/api/control/users/${root.id}`, { enabled: false, roleIds: [] }, admin.cookie, 'PUT')).status, 403);
  assert.equal((await call('/api/control/roles/viewer', { name: 'Overwrite built-in', permissions: [] }, admin.cookie, 'PUT')).status, 403);
  const delegated = await (await call('/api/control/roles', { name: 'Delegated access', permissions: ['access.view', 'access.edit'] }, admin.cookie)).json();
  const accessUser = await (await call('/api/control/users', { username: 'access-only', roleIds: [delegated.role.id] }, admin.cookie)).json();
  const accessLogin = await login('access-only', accessUser.temporaryPassword);
  const accessChanged = await call('/api/portal/password', { currentPassword: accessUser.temporaryPassword, newPassword: 'Access-fixture-only-password!' }, accessLogin.cookie);
  const accessCookie = cookie(accessChanged);
  assert.equal((await call('/api/control/roles', { name: 'Escalate', permissions: ['consumption.view'] }, accessCookie)).status, 403);
  assert.equal((await call('/api/control/users', { username: 'escalated', roleIds: ['administrator'] }, accessCookie)).status, 403);
  assert.equal((await call(`/api/control/users/${root.id}/reset-password`, {}, accessCookie)).status, 403);
  assert.equal((await call(`/api/control/users/${created.user.id}`, { enabled: false, roleIds: [] }, admin.cookie, 'PUT')).status, 200);
  assert.equal((await call('/api/portal/session', undefined, accountCookie).then(response => response.json())).authenticated, false);
});

test('SQLite persists identities, rotation and encrypted company secrets, without reseeding a rotated password', async t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-state-fixture-')), filename = path.join(directory, 'portal.sqlite');
  t.after(() => rmSync(directory, { recursive: true }));
  let store = providerStore({ filename });
  const receipt = store.submitApplication(form), bundle = companyBundle('https://provider.example', receipt.id);
  const admin = store.userByName('admin'), changed = await hashPortalPassword('Persisted-fixture-only-password!');
  store.approve(admin, receipt.id, bundle, '1.1.0');
  store.changePassword(admin.id, changed); store.close();
  const bytes = readFileSync(filename);
  for (const value of [bundle.temporaryPassword, bundle.activationCode, receipt.downloadKey]) assert.equal(bytes.includes(Buffer.from(value)), false);
  store = providerStore({ filename });
  assert.equal(store.userByName('admin').passwordHash, changed);
  assert.equal(store.download(bundle.installationId, receipt.downloadKey).bundle.activationCode, bundle.activationCode);
  store.close();
});

test('customer edition cannot expose central fleet modules or grant provider permissions', async t => {
  const store = createControlStore({ filename: ':memory:', edition: 'customer', bootstrap: { username: 'admin', passwordHash } });
  const { call, login } = await serve(t, { controlStore: store });
  const admin = await login();
  assert.equal((await call('/api/control/applications', form)).status, 404);
  assert.equal((await call('/api/control/applications', undefined, admin.cookie)).status, 423);
  assert.ok(store.availablePermissions.every(permission => !permission.startsWith('fleet.')));
  assert.equal((await call('/api/control/access', undefined, admin.cookie)).status, 423);
  assert.equal((await call('/api/control/roles', { name: 'Provider', permissions: ['fleet.view'] }, admin.cookie)).status, 423);
  assert.equal((await call('/api/control/installation/activate', { activationCode: activationCode() }, admin.cookie)).status, 409);
});

test('company bootstrap produces protected customer configuration and rejects injected settings', async () => {
  const bundle = companyBundle('https://provider.example/ai-finops');
  const document = bootstrapDocument(bundle, true), result = await bootstrapEnvironment(document);
  assert.ok(result.includes('PORTAL_LOGIN_USERNAME=superadmin\n'));
  assert.ok(result.includes('CONTROL_EDITION=customer\n'));
  assert.ok(result.includes('PORTAL_INITIAL_PASSWORD_CHANGE=true\n'));
  assert.ok(!result.includes(bundle.temporaryPassword)); assert.ok(!result.includes(bundle.activationCode));
  for (const change of [{ providerUrl: 'http://remote.example' }, { providerUrl: 'https://provider.example/?secret=injected' },
    { username: 'admin\nINJECTED=true' }, { reportingPolicy: 'other' }, { sourceCode: 'not-allowed' }]) {
    await assert.rejects(bootstrapEnvironment({ ...document, ...change }));
  }
});

test('customer reporting runs at exactly five-minute intervals and stops while consent is off', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const store = createControlStore({ filename: ':memory:', edition: 'customer', bootstrap: { username: 'superadmin', passwordHash },
    installation: { id: '12345678-1234-1234-1234-123456789012', providerUrl: 'https://provider.example', reportingEnabled: true } });
  store.saveActivation({ credential: secret(), activatedAt: new Date().toISOString(), reportingEnabled: true });
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body); calls.push({ url, body, options });
    return new Response(JSON.stringify(url.endsWith('/license') ? { installationId: store.localInstallation().id,
      instanceNonce: body.instanceNonce, enabled: true, reason: '', checkedAt: new Date().toISOString(),
      checkAfterSeconds: 60, ttlSeconds: 90, policy: 'online-license-v1' }
      : url.endsWith('/consent') ? { reportingEnabled: body.enabled, policy: reportingPolicy }
      : { accepted: true, sequence: body.sequence }), { headers: { 'Content-Type': 'application/json' } });
  };
  const client = createFleetClient({ store, version: '1.1.0', logger: quiet, start: true, fetchImpl,
    features: () => ({ azureConfigured: false, fabricConfigured: false, alertsConfigured: false, backgroundMonitoring: false }) });
  t.after(() => { client.stop(); store.close(); });
  t.mock.timers.tick(299999); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(item => !item.url.endsWith('/license')).length, 0);
  t.mock.timers.tick(1); await new Promise(resolve => setImmediate(resolve));
  const heartbeat = calls.find(item => item.url.endsWith('/heartbeat'));
  assert.ok(heartbeat);
  assert.equal(heartbeat.options.redirect, 'error'); assert.equal(heartbeat.body.resources, null);
  assert.deepEqual(Object.keys(heartbeat.body).sort(), ['instanceNonce', 'sequence', 'version', 'serviceSeconds', 'activeSeconds', 'features', 'resources'].sort());
  await client.consent(false);
  const count = calls.filter(item => !item.url.endsWith('/license')).length;
  t.mock.timers.tick(600000); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(item => !item.url.endsWith('/license')).length, count);
  assert.ok(calls.filter(item => item.url.endsWith('/license')).length >= 2);
  assert.equal(store.localInstallation().reportingEnabled, false);
});

function customerClient(t, fetchImpl) {
  const store = createControlStore({ filename: ':memory:', edition: 'customer', bootstrap: { username: 'superadmin', passwordHash },
    installation: { id: '12345678-1234-1234-1234-123456789012', providerUrl: 'https://provider.example', reportingEnabled: true } });
  store.saveActivation({ credential: secret(), activatedAt: new Date().toISOString(), reportingEnabled: true });
  const client = createFleetClient({ store, version: '1.1.0', logger: quiet, fetchImpl,
    features: () => ({ azureConfigured: false, fabricConfigured: false, alertsConfigured: false, backgroundMonitoring: false }) });
  t.after(() => { client.stop(); store.close(); });
  return { store, client };
}

test('withdrawing consent aborts an in-flight heartbeat and ignores its late acknowledgement', async t => {
  let finish, signal, sequence;
  const calls = [];
  const { store, client } = customerClient(t, (url, options) => {
    calls.push(url);
    const body = JSON.parse(options.body);
    if (url.endsWith('/heartbeat')) {
      signal = options.signal; sequence = body.sequence;
      return new Promise(resolve => { finish = resolve; });
    }
    return Promise.resolve(new Response(JSON.stringify({ reportingEnabled: body.enabled, policy: reportingPolicy })));
  });
  const pending = client.report();
  assert.equal(signal.aborted, false);
  await client.consent(false);
  assert.equal(signal.aborted, true);
  finish(new Response(JSON.stringify({ accepted: true, sequence })));
  await pending;
  await client.report();
  assert.equal(store.localInstallation().reportingEnabled, false);
  assert.equal(store.localInstallation().consentPending, false);
  assert.deepEqual(calls.map(url => url.split('/').at(-1)), ['heartbeat', 'consent']);
});

test('failed withdrawal stays visibly pending and retries consent only, rejecting a mismatched acknowledgement', async t => {
  const calls = [];
  const { store, client } = customerClient(t, async (url, options) => {
    calls.push(url);
    if (calls.length === 1) throw new Error('Fixture network failure');
    return new Response(JSON.stringify({ reportingEnabled: calls.length === 2 ? true : JSON.parse(options.body).enabled, policy: reportingPolicy }));
  });
  await assert.rejects(client.consent(false), error => error.status === 502);
  assert.equal(store.localInstallation().reportingEnabled, false);
  assert.equal(store.localInstallation().consentPending, true);
  assert.match(store.localInstallation().lastError, /withdrawal is pending/);
  await client.report();
  assert.equal(store.localInstallation().consentPending, true);
  assert.match(store.localInstallation().lastError, /Consent synchronization failed/);
  await client.report();
  assert.equal(store.localInstallation().consentPending, false);
  await client.report();
  assert.deepEqual(calls.map(url => url.split('/').at(-1)), ['consent', 'consent', 'consent']);
});

test('a later stop choice takes precedence over an older consent-enable response', async t => {
  let finish, signal;
  const { store, client } = customerClient(t, (url, options) => {
    const body = JSON.parse(options.body);
    if (body.enabled) {
      signal = options.signal;
      return new Promise(resolve => { finish = resolve; });
    }
    return Promise.resolve(new Response(JSON.stringify({ reportingEnabled: false, policy: reportingPolicy })));
  });
  const enabling = client.consent(true);
  await client.consent(false);
  assert.equal(signal.aborted, true);
  finish(new Response(JSON.stringify({ reportingEnabled: true, policy: reportingPolicy })));
  await assert.rejects(enabling, error => error.status === 409);
  assert.equal(store.localInstallation().reportingEnabled, false);
  assert.equal(store.localInstallation().consentPending, false);
  assert.equal(store.localInstallation().lastError, null);
});

test('shutdown aborts activation and consent without accessing closed SQLite or recording successful sync', async t => {
  for (const action of ['activation', 'consent']) {
    await t.test(action, async subtest => {
      let finish, signal;
      const { store, client } = customerClient(subtest, (url, options) => {
        signal = options.signal;
        return new Promise(resolve => { finish = resolve; });
      });
      const pending = action === 'activation' ? client.activate(activationCode()) : client.consent(false);
      client.stop(); store.close();
      assert.equal(signal.aborted, true);
      finish(new Response(JSON.stringify(action === 'activation'
        ? { activated: true, activatedAt: new Date().toISOString(), credential: secret(), reportingEnabled: true, intervalSeconds: 300, policy: reportingPolicy }
        : { reportingEnabled: false, policy: reportingPolicy })));
      await assert.rejects(pending, error => error.status === 503);
      await client.report();
      client.activity(); client.stop();
      await assert.rejects(client.consent(false), error => error.status === 503);
    });
  }
});
