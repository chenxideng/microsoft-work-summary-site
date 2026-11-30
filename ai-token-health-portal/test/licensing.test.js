import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createApp } from '../server.js';
import { companyBundle } from '../company-bootstrap.js';
import { createControlStore, secret } from '../control-store.js';
import { createFleetClient } from '../fleet-client.js';
import { hashPortalPassword } from '../portal-auth.js';
import { createLicenseIssuer } from '../license-protocol.js';

const password = 'Licensing-fixture-only-password!';
const passwordHash = await hashPortalPassword(password);
const quiet = { warn() {}, error() {} };
const form = { companyName: 'License fixture', location: 'Hong Kong', useCase: 'Synthetic testing only',
  startAt: '2026-11-20T00:00:00.000Z', contactName: 'Fixture', contactEmail: 'fixture@example.invalid',
  telemetryConsent: false, language: 'en' };
const features = () => ({ azureConfigured: false, fabricConfigured: false, alertsConfigured: false, backgroundMonitoring: false });

function fixture(t) {
  const provider = createControlStore({ filename: ':memory:', edition: 'provider', bootstrap: { username: 'admin', passwordHash } });
  const bundle = companyBundle('https://provider.example');
  provider.submitApplication(form, bundle, '1.5.0');
  const customer = createControlStore({ filename: ':memory:', edition: 'customer',
    bootstrap: { username: 'superadmin', passwordHash },
    installation: { id: bundle.installationId, providerUrl: bundle.providerUrl, reportingEnabled: false } });
  const calls = [];
  let online = true, transform = value => value;
  const fetchImpl = async (target, options) => {
    const body = JSON.parse(options.body), endpoint = new URL(target).pathname.split('/').at(-1);
    calls.push({ endpoint, body });
    if (!online) throw new Error('Fixture network unavailable.');
    const token = new Headers(options.headers).get('authorization')?.replace(/^Bearer /, '');
    const result = endpoint === 'activate' ? provider.activate(bundle.installationId, body.activationCode, body.instanceNonce, body.version)
      : endpoint === 'license' ? provider.validateLicense(bundle.installationId, token, body)
      : endpoint === 'consent' ? provider.reportingConsent(bundle.installationId, token, body)
      : provider.report(bundle.installationId, token, body);
    return new Response(JSON.stringify(transform(result)), { headers: { 'Content-Type': 'application/json' } });
  };
  const cleanup = [];
  t.after(async () => { for (const close of cleanup.reverse()) await close(); customer.close(); provider.close(); });
  return { provider, customer, bundle, calls, fetchImpl, cleanup: fn => cleanup.push(fn),
    clientOptions: { licensePublicKey: provider.licensePublicKey },
    setOnline: value => { online = value; }, transform: fn => { transform = fn; } };
}

test('active-by-default grants can be disabled and re-enabled without changing codes; optional telemetry is independent', async t => {
  const f = fixture(t);
  const client = createFleetClient({ store: f.customer, version: '1.5.0', features, fetchImpl: f.fetchImpl, logger: quiet, ...f.clientOptions });
  f.cleanup(() => client.stop());
  assert.equal(client.licenseStatus().enabled, false);
  await client.activate(f.bundle.activationCode);
  assert.equal(client.licenseStatus().enabled, true);
  assert.deepEqual(f.calls.map(item => item.endpoint), ['activate', 'license']);
  const actor = f.provider.userByName('admin');
  f.provider.setLicense(actor, f.bundle.installationId, false, 'Reapply and provide workload ownership evidence.');
  assert.equal((await client.checkLicense()).enabled, false);
  assert.equal(client.licenseStatus().reason, 'Reapply and provide workload ownership evidence.');
  f.provider.setLicense(actor, f.bundle.installationId, true);
  assert.equal((await client.checkLicense()).enabled, true);
  assert.equal(f.customer.localInstallation().reportingEnabled, false);
  const checks = f.calls.filter(item => item.endpoint === 'license');
  assert.ok(checks.length >= 3);
  for (const { body } of checks) assert.deepEqual(Object.keys(body).sort(), ['challenge', 'instanceNonce', 'version']);
  assert.equal(f.calls.some(item => item.endpoint === 'heartbeat'), false);
});

test('90-second expiry is exact, fail-closed, monotonic, not restored by restarting, and not extended by an invalid response', async t => {
  const f = fixture(t);
  let tick = 0, wall = Date.parse('2026-11-17T12:00:00Z');
  const options = { store: f.customer, version: '1.5.0', features, fetchImpl: f.fetchImpl, logger: quiet,
    monotonicClock: () => tick, wallClock: () => wall, ...f.clientOptions };
  const client = createFleetClient(options);
  f.cleanup(() => client.stop());
  await client.activate(f.bundle.activationCode);
  f.setOnline(false);
  tick = 60000; await client.checkLicense();
  tick = 89999; wall -= 365 * 86400000;
  assert.equal(client.licenseStatus().enabled, true);
  tick = 90000;
  assert.equal(client.licenseStatus().enabled, false);
  const restarted = createFleetClient(options);
  f.cleanup(() => restarted.stop());
  assert.equal(restarted.licenseStatus().enabled, false);
  f.setOnline(true);
  f.transform(value => ({ ...value, instanceNonce: secret() }));
  await restarted.checkLicense();
  assert.equal(restarted.licenseStatus().enabled, false);
  f.transform(value => value);
  assert.equal((await restarted.checkLicense()).enabled, true);
});

test('mandatory renewal starts on startup and repeats at exactly 60 seconds with telemetry disabled', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture(t);
  const installation = f.customer.installationSecret();
  const activated = f.provider.activate(f.bundle.installationId, f.bundle.activationCode, installation.instanceNonce, '1.5.0');
  f.customer.saveActivation(activated);
  let tick = 0;
  const client = createFleetClient({ store: f.customer, version: '1.5.0', features, fetchImpl: f.fetchImpl,
    logger: quiet, start: true, monotonicClock: () => tick, ...f.clientOptions });
  f.cleanup(() => client.stop());
  await client.checkLicense();
  assert.equal(f.calls.length, 1);
  tick = 59999; t.mock.timers.tick(59999);
  assert.equal(f.calls.length, 1);
  tick = 60000; t.mock.timers.tick(1);
  await client.checkLicense();
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(item => item.endpoint === 'license'));
});

test('signed leases reject changed states, forged issuers and replayed acknowledgements; suspension expires rather than extending entitlement', async t => {
  const f = fixture(t);
  let tick = 0, wall = Date.parse('2026-11-17T12:00:00Z'), saved;
  f.transform(value => { if (value.signature) saved = structuredClone(value); return value; });
  const client = createFleetClient({ store: f.customer, version: '1.5.0', features, fetchImpl: f.fetchImpl,
    logger: quiet, ...f.clientOptions, monotonicClock: () => tick, wallClock: () => wall });
  f.cleanup(() => client.stop());
  await client.activate(f.bundle.activationCode);
  assert.equal(client.licenseStatus().enabled, true);
  wall += 90000;
  assert.equal(client.licenseStatus().enabled, false);
  wall -= 90000;
  assert.equal(client.licenseStatus().enabled, false);
  f.transform(() => saved);
  tick += 90000;
  assert.equal((await client.checkLicense()).enabled, false);
  f.transform(value => ({ ...value, enabled: true, reason: 'Changed after signing' }));
  assert.equal((await client.checkLicense()).enabled, false);
  const impostor = createLicenseIssuer(Buffer.alloc(32, 9));
  f.transform(value => ({ ...value, signature: impostor.sign(value) }));
  assert.equal((await client.checkLicense()).enabled, false);
  f.transform(value => value);
  assert.equal((await client.checkLicense()).enabled, true);
});

test('disabled codes cannot activate and license credentials are bound to one installation nonce', t => {
  const f = fixture(t), actor = f.provider.userByName('admin'), nonce = secret();
  f.provider.setLicense(actor, f.bundle.installationId, false);
  assert.throws(() => f.provider.activate(f.bundle.installationId, f.bundle.activationCode, nonce, '1.5.0'), error => error.status === 403);
  f.provider.setLicense(actor, f.bundle.installationId, true);
  const result = f.provider.activate(f.bundle.installationId, f.bundle.activationCode, nonce, '1.5.0');
  assert.throws(() => f.provider.validateLicense(f.bundle.installationId, result.credential, { instanceNonce: secret(), version: '1.5.0' }), error => error.status === 403);
  assert.throws(() => f.provider.validateLicense(f.bundle.installationId, secret(), { instanceNonce: nonce, version: '1.5.0' }), error => error.status === 403);
  assert.throws(() => f.provider.activate(f.bundle.installationId, f.bundle.activationCode, secret(), '1.5.0'), error => error.status === 409);
});

test('customer server blocks direct protected API access before activation and after disable, while recovery and password services remain reachable', async t => {
  const f = fixture(t);
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const app = createApp({ env: { PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'superadmin',
    PORTAL_LOGIN_PASSWORD_HASH: passwordHash, AZURE_PORTAL_ORIGIN: origin },
  controlStore: f.customer, fleetFetch: f.fetchImpl, fleetLicensePublicKey: f.provider.licensePublicKey, logger: quiet, version: '1.5.0' });
  server.on('request', app);
  f.cleanup(async () => { app.locals.stopControlPlane(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  let cookie = '';
  const call = (path, body) => fetch(origin + path, { method: body ? 'POST' : 'GET',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Portal-Request': '1' },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await call('/api/demo/dashboard')).status, 401);
  const login = await call('/api/portal/login', { username: 'superadmin', password });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().find(value => value.includes('aict-portal-session=')).split(';')[0];
  assert.equal((await call('/api/demo/dashboard')).status, 423);
  assert.equal((await call('/api/control/installation')).status, 200);
  assert.equal((await call('/api/control/installation/activate', { activationCode: f.bundle.activationCode })).status, 200);
  assert.equal((await call('/api/demo/dashboard')).status, 200);
  f.provider.setLicense(f.provider.userByName('admin'), f.bundle.installationId, false, 'Please reapply.');
  assert.equal((await call('/api/control/installation/license', {})).status, 200);
  for (const path of ['/api/demo/dashboard', '/api/demo/export', '/api/config', '/api/azure/session',
    '/api/control/access', '/api/control/audit', '/api/azure/login']) {
    const response = await call(path);
    assert.equal(response.status, 423, path);
    assert.equal(response.headers.get('x-portal-license-required'), '1');
  }
  const publicSession = await (await call('/api/portal/session')).json();
  assert.equal(publicSession.license.enabled, false);
  assert.equal(JSON.stringify(publicSession).includes(f.customer.installationSecret().credential), false);
  f.provider.setLicense(f.provider.userByName('admin'), f.bundle.installationId, true);
  await call('/api/control/installation/license', {});
  assert.equal((await call('/api/demo/dashboard')).status, 200);
});
