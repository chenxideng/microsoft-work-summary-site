import { DatabaseSync } from 'node:sqlite';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { normalizeClientIp } from './access-geolocation.js';

export const accessLogPolicy = Object.freeze({ retentionDays: 90, maxRecords: 20000, pageSize: 25 });
export const accessLogKinds = ['page_view', 'login_success', 'login_failure'];
export const accessLogPages = ['home', 'login', 'dashboard', 'live', 'admin', 'account', 'download', 'other'];
export const dashboardSections = ['overview', 'health', 'apps', 'models', 'optimization', 'alerts', 'foundation'];
export const administrationSections = ['companies', 'access', 'installation', 'audit', 'visits'];
const invalid = message => Object.assign(new Error(message), { status: 400, code: 'invalid-access-log-filter' });

export function accessLogQuery(query) {
  const allowed = ['page', 'kind', 'username', 'ip', 'from', 'to'];
  if (!query || Array.isArray(query) || Object.keys(query).some(key => !allowed.includes(key))
    || Object.values(query).some(value => typeof value !== 'string')) throw invalid('Unsupported or repeated access-log filter.');
  const page = query.page === undefined ? 1 : Number(query.page);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 || (query.page !== undefined && !/^[1-9]\d*$/.test(query.page))) {
    throw invalid('Select a valid access-log page.');
  }
  const kind = query.kind || 'all', username = query.username?.trim() || '', ip = query.ip ? normalizeClientIp(query.ip) : null;
  if (!['all', ...accessLogKinds].includes(kind) || username.length > 64 || /[\u0000-\u001f\u007f]/.test(username)
    || (query.ip && !ip)) throw invalid('Select valid event, account and IP filters.');
  const day = value => {
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid('Use valid Hong Kong calendar dates.');
    const time = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw invalid('Use valid Hong Kong calendar dates.');
    return time - 8 * 3600000;
  };
  const start = day(query.from), end = day(query.to);
  if (start !== null && end !== null && start > end) throw invalid('The start date must not follow the end date.');
  return { page, kind, username, ip, from: start === null ? null : new Date(start).toISOString(),
    to: end === null ? null : new Date(end + 86400000).toISOString() };
}

export function createAccessLogStore({ filename, clock = Date.now } = {}) {
  if (!filename || (filename !== ':memory:' && !path.isAbsolute(filename))) throw new Error('Access-log storage must use an absolute private path.');
  if (filename !== ':memory:') {
    const directory = path.dirname(filename);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory).isSymbolicLink()) throw new Error('Access-log storage cannot use a symbolic-link directory.');
    const existing = lstatSync(filename, { throwIfNoEntry: false });
    if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('Access-log storage must be a regular file.');
  }
  const db = new DatabaseSync(filename);
  if (db.prepare('PRAGMA user_version').get().user_version > 1) {
    db.close(); throw new Error('The access-log database requires a newer application version.');
  }
  if (filename !== ':memory:') chmodSync(filename, 0o600);
  db.exec(`PRAGMA page_size=4096;
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA wal_autocheckpoint=32;
    PRAGMA journal_size_limit=262144;
    PRAGMA max_page_count=4096;
    CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS access_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_at TEXT NOT NULL, kind TEXT NOT NULL, origin TEXT NOT NULL,
      username TEXT, user_id TEXT, client_ip TEXT, country_code TEXT, region TEXT, city TEXT,
      geo_status TEXT NOT NULL, database_month TEXT, page TEXT NOT NULL, section TEXT,
      workspace_source TEXT, browser TEXT NOT NULL, operating_system TEXT NOT NULL,
      device TEXT NOT NULL, http_status INTEGER, duration_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS access_events_time ON access_events(occurred_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS access_events_account ON access_events(username,occurred_at DESC);
    PRAGMA user_version=1;`);
  const at = () => new Date(clock()).toISOString();
  db.prepare("INSERT OR IGNORE INTO metadata VALUES('startedAt',?)").run(at());
  const startedAt = db.prepare("SELECT value FROM metadata WHERE name='startedAt'").get().value;
  let closed = false;
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const prune = (limit = accessLogPolicy.maxRecords) => {
    db.prepare('DELETE FROM access_events WHERE occurred_at < ?')
      .run(new Date(clock() - accessLogPolicy.retentionDays * 86400000).toISOString());
    db.prepare(`DELETE FROM access_events WHERE id IN
      (SELECT id FROM access_events ORDER BY occurred_at DESC,id DESC LIMIT -1 OFFSET ?)`).run(limit);
  };
  return {
    append(event) {
      if (!accessLogKinds.includes(event.kind) || !['http', 'navigation'].includes(event.origin)
        || !accessLogPages.includes(event.page)) throw new Error('Invalid internal access-log event.');
      return transaction(() => {
        prune(accessLogPolicy.maxRecords - 1);
        const result = db.prepare(`INSERT INTO access_events(occurred_at,kind,origin,username,user_id,client_ip,
          country_code,region,city,geo_status,database_month,page,section,workspace_source,browser,operating_system,
          device,http_status,duration_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(at(), event.kind, event.origin, event.username ?? null, event.userId ?? null, event.ip ?? null,
            event.location.countryCode, event.location.region, event.location.city, event.location.status,
            event.location.databaseMonth, event.page, event.section ?? null, event.workspaceSource ?? null,
            event.browser, event.operatingSystem, event.device, event.httpStatus ?? null, event.durationMs ?? null);
        return Number(result.lastInsertRowid);
      });
    },
    list(query) {
      return transaction(() => {
        prune();
        const conditions = [], values = [];
        for (const [value, clause] of [[query.kind !== 'all' ? query.kind : null, 'kind=?'],
          [query.username || null, 'instr(lower(COALESCE(username,\'\')),lower(?))>0'],
          [query.ip, 'client_ip=?'], [query.from, 'occurred_at>=?'], [query.to, 'occurred_at<?']]) {
          if (value !== null) { conditions.push(clause); values.push(value); }
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const statistics = db.prepare(`SELECT COUNT(*) AS total,
          COALESCE(SUM(kind='page_view'),0) AS pageViews, COALESCE(SUM(kind='login_success'),0) AS loginSuccess,
          COALESCE(SUM(kind='login_failure'),0) AS loginFailure, COUNT(DISTINCT client_ip) AS distinctIPs
          FROM access_events ${where}`).get(...values);
        const items = db.prepare(`SELECT id,occurred_at AS occurredAt,kind,origin,username,client_ip AS ip,
          country_code AS countryCode,region,city,geo_status AS geoStatus,database_month AS databaseMonth,
          page,section,workspace_source AS workspaceSource,browser,operating_system AS operatingSystem,
          device,http_status AS httpStatus,duration_ms AS durationMs FROM access_events ${where}
          ORDER BY occurred_at DESC,id DESC LIMIT ? OFFSET ?`)
          .all(...values, accessLogPolicy.pageSize, (query.page - 1) * accessLogPolicy.pageSize);
        return { items, total: statistics.total, page: query.page, pageSize: accessLogPolicy.pageSize,
          statistics, policy: accessLogPolicy, startedAt, queriedAt: at() };
      });
    },
    prune: () => transaction(() => prune()),
    health: () => { db.prepare('SELECT 1').get(); return 'connected'; },
    close() { if (!closed) { closed = true; db.close(); } },
  };
}
