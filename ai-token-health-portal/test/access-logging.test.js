import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import express from 'express';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../server.js';
import { createControlStore } from '../control-store.js';
import { hashPortalPassword } from '../portal-auth.js';
import { accessClientSummary, createAccessLogging } from '../access-logging.js';
import { createAccessLogStore, accessLogPolicy, accessLogQuery } from '../access-log-store.js';
import { createAccessGeolocation, normalizeClientIp, publicClientIp } from '../access-geolocation.js';

const password = 'Access-fixture-only-password!';
const passwordHash = await hashPortalPassword(password);
const quiet = { warn() {}, error() {} };
const timestamp = Date.parse('2026-11-17T15:00:00.000Z');
const location = { status: 'available', countryCode: 'HK', region: 'Fixture region', city: 'Fixture city', databaseMonth: '2026-11' };
const event = extra => ({ kind: 'page_view', origin: 'http', page: 'home', ip: '8.8.8.8',
  username: 'admin', userId: 'fixture-user', location, browser: 'Chrome 140', operatingSystem: 'Windows',
  device: 'Desktop', httpStatus: 200, durationMs: 5, ...extra });

async function fixtureGeo(options = {}) {
  const queries = [], downloads = [];
  const geo = createAccessGeolocation({ now: () => new Date(timestamp), logger: quiet,
    fetcher: async target => { downloads.push(target); return new Response(gzipSync(Buffer.from('fixture city database'))); },
    readerFactory: () => ({ metadata: { databaseType: 'Fixture-City' }, get: ip => {
      queries.push(ip); return { country: { iso_code: 'HK' }, subdivisions: [{ names: { en: 'Fixture region' } }],
        city: { names: { en: 'Fixture city' } }, location: { latitude: 22.3, longitude: 114.2 }, postal: { code: 'not-collected' } };
    } }), ...options });
  await geo.load();
  return { geo, queries, downloads };
}

async function serve(t, options = {}) {
  const control = createControlStore({ filename: ':memory:', edition: options.customer ? 'customer' : 'provider',
    bootstrap: { username: 'admin', passwordHash } });
  const records = options.records || createAccessLogStore({ filename: ':memory:', clock: () => timestamp });
  const { geo } = await fixtureGeo();
  const server = createServer().listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`, base = origin + '/ai-finops';
  const app = createApp({ env: { BASE_PATH: '/ai-finops', AZURE_PORTAL_ORIGIN: origin,
    PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'admin', PORTAL_LOGIN_PASSWORD_HASH: passwordHash },
  controlStore: control, accessLogStore: records, accessGeolocation: geo, now: () => new Date(timestamp), logger: quiet });
  server.on('request', app);
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); app.locals.stopAlertWorker(); app.locals.stopControlPlane();
    if (options.customer) { records.close(); geo.stop(); }
  });
  const json = (route, body, cookie = '', additional = {}) => fetch(base + route, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Portal-Request': '1',
      ...(cookie ? { Cookie: cookie } : {}), ...additional }, body: JSON.stringify(body),
  });
  const login = async (username = 'admin', suppliedPassword = password, headers = {}) => {
    const response = await json('/api/portal/login', { username, password: suppliedPassword }, '', headers);
    const cookie = response.headers.getSetCookie().find(value => value.startsWith('aict-portal-session='))?.split(';')[0];
    return { response, cookie };
  };
  return { app, control, records, base, origin, json, login };
}

test('IP normalization handles mapped IPv4 and IPv6 without accepting forwarded chains or inferring locations for reserved networks', () => {
  assert.equal(normalizeClientIp('::ffff:8.8.8.8'), '8.8.8.8');
  assert.equal(normalizeClientIp('::FFFF:0808:0808'), '8.8.8.8');
  assert.equal(normalizeClientIp('2001:4860:4860:0000:0000:0000:0000:8888'), '2001:4860:4860::8888');
  assert.equal(normalizeClientIp('fe80::1%eth0'), 'fe80::1');
  for (const value of ['1.1.1.1,8.8.8.8', '8.8.8.8:443', 'invalid', [], null]) assert.equal(normalizeClientIp(value), null);
  for (const value of ['127.0.0.1', '::1', '::ffff:10.0.0.1', '192.168.10.3', '100.64.0.1', '169.254.1.1',
    '203.0.113.8', '2001:db8::1', 'fc00::1', 'fe80::1']) assert.equal(publicClientIp(value), false, value);
  for (const value of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(publicClientIp(value), true);
});

test('city lookup stays offline, excludes precise coordinates, and never sends visitor IPs in database downloads', async () => {
  const { geo, queries, downloads } = await fixtureGeo();
  assert.equal(geo.status().state, 'ready');
  assert.deepEqual(geo.lookup('8.8.8.8'), location);
  assert.equal(geo.lookup('127.0.0.1').status, 'private_network');
  assert.equal(geo.lookup('invalid').status, 'unavailable');
  assert.deepEqual(queries, ['8.8.8.8']);
  assert.deepEqual(downloads, ['https://download.db-ip.com/free/dbip-city-lite-2026-11.mmdb.gz']);
  assert.equal(JSON.stringify(geo.lookup('8.8.8.8')).includes('latitude'), false);
  assert.equal(JSON.stringify(geo.lookup('8.8.8.8')).includes('postal'), false);
  await geo.load({ refresh: true });
  assert.equal(downloads.length, 2);
  geo.stop();
});

test('missing or corrupt geolocation is explicitly unavailable rather than a fabricated city', async () => {
  let errors = 0;
  const { geo } = await fixtureGeo({ fetcher: async () => new Response('not gzip'), readerFactory: undefined,
    logger: { error() { errors++; } } });
  assert.equal(geo.status().state, 'unavailable'); assert.equal(errors, 1);
  assert.equal(geo.lookup('8.8.8.8').status, 'unavailable');
  const noMatch = await fixtureGeo({ readerFactory: () => ({ metadata: { databaseType: 'Fixture-City' }, get: () => null }) });
  assert.equal(noMatch.geo.lookup('8.8.8.8').status, 'unknown');
  geo.stop(); noMatch.geo.stop();
});

test('a configured local database can be refreshed again and symlink databases are rejected', async t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-geo-fixture-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const filename = path.join(directory, 'dbip-city-lite-2026-11.mmdb');
  writeFileSync(filename, 'fixture');
  let loads = 0;
  const { geo, downloads } = await fixtureGeo({ filename, readerFactory: () => {
    loads++; return { metadata: { databaseType: 'Fixture-City' }, get: () => null };
  } });
  assert.equal(loads, 1); assert.equal(downloads.length, 0);
  await geo.load({ refresh: true }); assert.equal(loads, 2); assert.equal(downloads.length, 1);
  geo.stop();
  if (process.platform !== 'win32') {
    const linked = path.join(directory, 'linked-dbip-city-lite-2026-11.mmdb'); symlinkSync(filename, linked);
    const rejected = await fixtureGeo({ filename: linked });
    assert.equal(rejected.geo.status().state, 'unavailable'); rejected.geo.stop();
  }
});

test('browser summary retains only coarse client-reported family and device information', () => {
  const result = accessClientSummary('Mozilla/5.0 (Windows NT 10.0) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0 secret-device-identifier');
  assert.deepEqual(result, { browser: 'Edge 141', operatingSystem: 'Windows', device: 'Desktop' });
  assert.equal(JSON.stringify(result).includes('secret-device-identifier'), false);
  assert.equal(accessClientSummary('Googlebot/2.1').device, 'Bot / automation');
});

test('the exact 20,000-record cap deletes the oldest retained event before a new insertion', t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aict-access-cap-')), filename = path.join(directory, 'access.sqlite');
  const store = createAccessLogStore({ filename, clock: () => timestamp });
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const db = new DatabaseSync(filename);
  db.exec(`WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM seq WHERE x<20000)
    INSERT INTO access_events(occurred_at,kind,origin,geo_status,page,browser,operating_system,device)
    SELECT '2026-11-17T14:00:00.000Z','page_view','http','unknown','home','Unknown','Unknown','Unknown' FROM seq`);
  db.close();
  store.append(event({ username: 'newest-fixture' }));
  const result = store.list(accessLogQuery({}));
  assert.equal(result.total, accessLogPolicy.maxRecords); assert.equal(result.items.length, 25);
  assert.equal(result.items[0].username, 'newest-fixture'); assert.equal(result.items[0].id, 20001);
  const check = new DatabaseSync(filename);
  assert.equal(check.prepare('SELECT MIN(id) AS oldest FROM access_events').get().oldest, 2); check.close();
  assert.equal(store.list(accessLogQuery({ page: '800' })).items.length, 25);
});

test('90-day retention has an exact cutoff and Hong Kong date filters include only the selected local day', t => {
  let tick = timestamp - 90 * 86400000 - 1;
  const store = createAccessLogStore({ filename: ':memory:', clock: () => tick });
  t.after(() => store.close());
  store.append(event({ username: 'expired' }));
  tick++; store.append(event({ username: 'boundary' }));
  tick = timestamp; store.prune();
  assert.equal(store.list(accessLogQuery({})).total, 1);
  assert.equal(store.list(accessLogQuery({})).items[0].username, 'boundary');
  for (const [at, name] of [['2026-11-16T15:59:59.999Z', 'before-HKT-day'], ['2026-11-16T16:00:00.000Z', 'start-HKT-day'],
    ['2026-11-17T15:59:59.999Z', 'end-HKT-day'], ['2026-11-17T16:00:00.000Z', 'after-HKT-day']]) {
    tick = Date.parse(at); store.append(event({ username: name }));
  }
  const result = store.list(accessLogQuery({ from: '2026-11-17', to: '2026-11-17' }));
  assert.deepEqual(result.items.map(item => item.username), ['end-HKT-day', 'start-HKT-day']);
  assert.equal(store.list(accessLogQuery({ username: "' OR 1=1 --" })).total, 0);
  for (const query of [{ from: '2026-02-30' }, { from: '2026-11-18', to: '2026-11-17' }, { page: '0' },
    { page: '1.1' }, { kind: 'invented' }, { username: ['admin'] }, { ip: '1.2.3.4,8.8.8.8' }, { token: 'not-permitted' }]) {
    assert.throws(() => accessLogQuery(query), error => error.status === 400);
  }
});

test('HTTP documents and all sign-in results are recorded without passwords, query strings, cookies, full UA or referrers', async t => {
  const f = await serve(t);
  const headers = { 'X-Forwarded-For': '1.1.1.1, ::ffff:8.8.8.8', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/141.0.0.0 private-ua-marker',
    Referer: 'https://example.invalid/?code=private-referrer-marker' };
  await fetch(f.base + '/?code=private-query-marker', { headers });
  await fetch(f.base + '/login/?access_token=not-stored', { headers });
  await fetch(f.base + '/', { method: 'HEAD', headers });
  await fetch(f.base + '/healthz', { headers });
  await fetch(f.base + '/api/demo/dashboard', { headers });
  await fetch(f.base + '/assets/not-a-real-static-file.js', { headers });
  await fetch(f.origin + '/outside-this-application/', { headers });
  const failed = await f.login('admin', 'private-password-marker', headers);
  assert.equal(failed.response.status, 401);
  const unknown = await f.login('unknown-input-must-not-be-saved', 'private-password-marker', headers);
  assert.equal(unknown.response.status, 401);
  const success = await f.login('admin', password, headers);
  assert.equal(success.response.status, 200);
  const malformed = await fetch(f.base + '/api/portal/login', { method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"password":"private-malformed-marker"' });
  assert.equal(malformed.status, 400);
  const result = f.records.list(accessLogQuery({}));
  assert.equal(result.total, 7);
  assert.equal(result.statistics.pageViews, 3); assert.equal(result.statistics.loginSuccess, 1); assert.equal(result.statistics.loginFailure, 3);
  assert.ok(result.items.every(item => item.ip === '8.8.8.8'));
  assert.ok(result.items.some(item => item.kind === 'login_success' && item.username === 'admin'));
  const serialized = JSON.stringify(result);
  for (const value of ['private-query-marker', 'not-stored', 'private-referrer-marker', 'private-ua-marker', 'private-password-marker',
    'private-malformed-marker', 'unknown-input-must-not-be-saved', success.cookie.split('=')[1]]) assert.equal(serialized.includes(value), false, value);
});

test('aborted document requests retain the address captured before disconnect and are recorded once as 499', async t => {
  const records = createAccessLogStore({ filename: ':memory:', clock: () => timestamp });
  const { geo } = await fixtureGeo();
  const recorder = createAccessLogging({ store: records, geolocation: geo, auth: { current: () => null }, logger: quiet });
  const app = express(); app.set('trust proxy', 'loopback'); app.use(recorder.middleware);
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  app.get('/', (req, res) => {
    const timer = setTimeout(() => res.end('too late'), 5000);
    res.once('close', () => clearTimeout(timer));
    entered();
  });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); recorder.stop(); });
  const request = httpRequest({ hostname: '127.0.0.1', port: server.address().port, path: '/',
    headers: { 'X-Forwarded-For': '8.8.8.8' } });
  const aborted = once(request, 'error');
  request.end(); await ready; request.destroy(); await aborted;
  for (let attempt = 0; attempt < 30 && records.list(accessLogQuery({})).total === 0; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const result = records.list(accessLogQuery({}));
  assert.equal(result.total, 1); assert.equal(result.items[0].httpStatus, 499); assert.equal(result.items[0].ip, '8.8.8.8');
});

test('only provider superadmin may read access logs; navigation derives actor/IP and cannot forge identity or page permissions', async t => {
  const f = await serve(t);
  assert.equal((await fetch(f.base + '/api/control/access-logs')).status, 401);
  const root = f.control.userByName('admin');
  const role = f.control.createRole(root, { name: 'Access list fixture', permissions: ['access.view'] });
  const reader = f.control.createUser(root, { username: 'reader', roleIds: [role.id] }, passwordHash);
  f.control.changePassword(reader.id, passwordHash);
  const user = await f.login('reader');
  assert.equal((await fetch(f.base + '/api/control/access-logs', { headers: { Cookie: user.cookie } })).status, 403);
  assert.equal((await f.json('/api/control/access-logs/geolocation/refresh', {}, user.cookie)).status, 403);
  assert.equal((await f.json('/api/control/access-logs/navigation', { page: 'admin', section: 'visits' }, user.cookie)).status, 403);
  const admin = await f.login();
  const before = f.records.list(accessLogQuery({})).total;
  assert.equal((await f.json('/api/control/access-logs/navigation', { page: 'dashboard', section: 'health', workspaceSource: 'live' },
    admin.cookie, { 'X-Forwarded-For': '8.8.8.8' })).status, 202);
  for (const body of [{ page: 'admin', section: 'visits', ip: '1.1.1.1' }, { page: 'admin', section: 'visits', username: 'forged' },
    { page: 'arbitrary', section: 'health' }, { page: 'admin', section: 'visits', workspaceSource: 'live' }]) {
    assert.equal((await f.json('/api/control/access-logs/navigation', body, admin.cookie)).status, 400);
  }
  const response = await fetch(f.base + '/api/control/access-logs?kind=page_view', { headers: { Cookie: admin.cookie } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(f.records.list(accessLogQuery({})).total, before + 1);
  assert.equal(data.items[0].username, 'admin'); assert.equal(data.items[0].origin, 'navigation'); assert.equal(data.items[0].ip, '8.8.8.8');
  assert.equal(data.items[0].httpStatus, null); assert.equal(data.policy.retentionDays, 90); assert.equal(data.policy.maxRecords, 20000);
  assert.equal((await fetch(f.base + '/api/control/access-logs?page=1&page=2', { headers: { Cookie: admin.cookie } })).status, 400);
});

test('customer installations never enable provider page logging or send visitor IPs centrally', async t => {
  const f = await serve(t, { customer: true });
  await fetch(f.base + '/login/');
  await f.login();
  const session = await (await fetch(f.base + '/api/portal/session')).json();
  assert.equal(session.accessLogging, undefined);
  assert.equal(f.records.list(accessLogQuery({})).total, 0);
});

test('retention cleanup runs every minute and operational logging failure is visible without breaking valid authentication', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let purges = 0;
  const geo = { load: async () => ({}), lookup: () => location, status: () => ({ state: 'ready' }), stop() {} };
  const recorder = createAccessLogging({ store: { prune() { purges++; }, health: () => 'connected', close() {} },
    geolocation: geo, auth: { current: () => null }, start: true, logger: quiet });
  t.mock.timers.tick(59999); assert.equal(purges, 0);
  t.mock.timers.tick(1); assert.equal(purges, 1); recorder.stop();
  const records = { append() { throw Object.assign(new Error('Fixture full storage.'), { code: 'SQLITE_FULL' }); },
    list: () => ({}), health: () => 'connected', close() {} };
  const f = await serve(t, { records });
  await fetch(f.base + '/');
  const admin = await f.login(); assert.equal(admin.response.status, 200);
  const health = await (await fetch(f.base + '/healthz')).json();
  assert.equal(health.accessLogging.status, 'degraded'); assert.equal(health.accessLogging.writeErrors, 2);
  assert.equal((await f.json('/api/control/access-logs/navigation', { page: 'admin', section: 'visits' }, admin.cookie)).status, 503);
});
