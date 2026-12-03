import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parsePortalVerifier } from './portal-auth.js';
import { createLicenseIssuer } from './license-protocol.js';

export const reportingPolicy = 'minimal-usage-v1';
export const licensePolicy = 'online-license-v1';
export const licenseCheckSeconds = 60;
export const licenseTtlSeconds = 90;
export const permissions = Object.freeze({
  'consumption.view': [],
  'alerts.view': ['consumption.view'],
  'alerts.edit': ['consumption.view', 'alerts.view'],
  'configuration.view': ['consumption.view'],
  'configuration.edit': ['consumption.view', 'configuration.view'],
  'assistant.view': ['consumption.view'],
  'exports.view': ['consumption.view'],
  'access.view': [],
  'access.edit': ['access.view'],
  'installation.view': [],
  'installation.edit': ['installation.view'],
  'fleet.view': [],
  'fleet.edit': ['fleet.view'],
});
export const secret = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const activationCode = () => randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g).join('-');
export const codePattern = /^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/;
export const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const secretPattern = /^[A-Za-z0-9_-]{43}$/;
export const versionPattern = /^\d+\.\d+\.\d+$/;

export function controlError(message, status = 400) {
  return Object.assign(new Error(message), { status, code: 'control-plane-rejected' });
}

export function exactObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw controlError('Unsupported or invalid request fields.');
  }
  return value;
}

export function providerUrl(value, production = false) {
  let url;
  try { url = new URL(value); } catch { throw controlError('A valid provider URL is required.'); }
  if (url.username || url.password || url.search || url.hash || !/^\/(?:[a-z0-9-]+\/?)?$/.test(url.pathname)
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && !production && ['127.0.0.1', 'localhost'].includes(url.hostname)))) {
    throw controlError('The provider must use HTTPS. Loopback HTTP is test/development only.');
  }
  return url.href.replace(/\/$/, '');
}

function matches(value, expected) {
  return typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected)
    && timingSafeEqual(Buffer.from(digest(value), 'hex'), Buffer.from(expected, 'hex'));
}

function protectedKey(filename) {
  const directory = path.dirname(filename);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(directory).isSymbolicLink()) throw new Error('Control storage cannot use a symbolic-link directory.');
  for (const name of [filename, `${filename}.key`]) {
    if (existsSync(name) && (!lstatSync(name).isFile() || lstatSync(name).isSymbolicLink())) {
      throw new Error('Control storage and encryption key must be regular files.');
    }
  }
  const keyfile = `${filename}.key`;
  if (!existsSync(keyfile)) {
    if (existsSync(filename)) throw new Error('The control database encryption key is missing. Restore its matching backup.');
    writeFileSync(keyfile, randomBytes(32), { flag: 'wx', mode: 0o600 });
  }
  const key = readFileSync(keyfile);
  if (key.length !== 32) throw new Error('Control database encryption key has an invalid length.');
  chmodSync(keyfile, 0o600);
  return key;
}

export function createControlStore({ filename, edition = 'provider', bootstrap, clock = Date.now, installation = null } = {}) {
  if (!['provider', 'customer'].includes(edition)) throw new Error('CONTROL_EDITION must be provider or customer.');
  if (!filename || (filename !== ':memory:' && !path.isAbsolute(filename))) throw new Error('PORTAL_STATE_PATH must be absolute.');
  if (!bootstrap?.username || !bootstrap.passwordHash) throw new Error('Persistent portal access requires bootstrap credentials.');
  parsePortalVerifier(bootstrap.passwordHash);
  const key = filename === ':memory:' ? randomBytes(32) : protectedKey(filename);
  const licenseIssuer = createLicenseIssuer(key);
  const db = new DatabaseSync(filename);
  const schemaVersion = db.prepare('PRAGMA user_version').get().user_version;
  if (schemaVersion > 3) {
    db.close();
    throw new Error('The control database requires a newer application version.');
  }
  if (filename !== ':memory:') chmodSync(filename, 0o600);
  const applicationSchema = `CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY, company_name TEXT NOT NULL, location TEXT NOT NULL,
    use_case TEXT NOT NULL, start_at TEXT NOT NULL, contact_name TEXT NOT NULL,
    contact_email TEXT NOT NULL, submitted_at TEXT NOT NULL,
    receipt_hash TEXT NOT NULL, expires_at TEXT, bootstrap_ciphertext TEXT,
    version TEXT, download_count INTEGER NOT NULL DEFAULT 0, downloaded_at TEXT,
    activation_hash TEXT, activated_at TEXT, instance_nonce TEXT,
    credential_hash TEXT, revoked_at TEXT, telemetry_enabled INTEGER NOT NULL,
    consent_policy TEXT NOT NULL, consent_at TEXT NOT NULL,
    sequence INTEGER NOT NULL DEFAULT 0, last_seen TEXT,
    service_seconds INTEGER NOT NULL DEFAULT 0, active_seconds INTEGER NOT NULL DEFAULT 0,
    features TEXT, resources TEXT,
    approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected')),
    reviewed_at TEXT, reviewed_by TEXT, review_note TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en', license_enabled INTEGER NOT NULL DEFAULT 0,
    license_reason TEXT NOT NULL DEFAULT '', license_changed_at TEXT, license_checked_at TEXT
  )`;
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      superadmin INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 1,
      session_version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      builtin INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL REFERENCES roles(id), permission TEXT NOT NULL,
      PRIMARY KEY (role_id, permission)
    );
    CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL REFERENCES users(id), role_id TEXT NOT NULL REFERENCES roles(id),
      PRIMARY KEY (user_id, role_id)
    );
    CREATE TABLE IF NOT EXISTS audit (
      id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, actor TEXT NOT NULL,
      action TEXT NOT NULL, target TEXT NOT NULL
    );
    ${applicationSchema};
  `);
  const at = () => new Date(clock()).toISOString();
  const statement = sql => db.prepare(sql);
  const setting = (name, fallback = null) => {
    const row = statement('SELECT value FROM settings WHERE name = ?').get(name);
    return row ? JSON.parse(row.value) : fallback;
  };
  const set = (name, value) => statement('INSERT INTO settings(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value')
    .run(name, JSON.stringify(value));
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const audit = (actor, action, target) => statement('INSERT INTO audit VALUES(?,?,?,?,?)').run(randomUUID(), at(), actor, action, target);
  transaction(() => {
    const columns = statement('PRAGMA table_info(applications)').all().map(column => column.name);
    if (!columns.includes('approval_status')) {
      if (columns.some(name => !/^[a-z_]+$/.test(name))) throw new Error('Unsupported legacy application schema.');
      const names = columns.join(',');
      db.exec(`ALTER TABLE applications RENAME TO applications_before_approval;
        ${applicationSchema};
        INSERT INTO applications(${names},approval_status,reviewed_at)
          SELECT ${names},CASE WHEN activated_at IS NOT NULL THEN 'approved' ELSE 'pending' END,activated_at
          FROM applications_before_approval;
        UPDATE applications SET expires_at=NULL,bootstrap_ciphertext=NULL,version=NULL,activation_hash=NULL
          WHERE approval_status='pending';
        DROP TABLE applications_before_approval;`);
      audit('system', 'applications.approval_required_for_unactivated', 'applications');
    }
    const updatedColumns = statement('PRAGMA table_info(applications)').all().map(column => column.name);
    if (!updatedColumns.includes('language')) db.exec("ALTER TABLE applications ADD COLUMN language TEXT NOT NULL DEFAULT 'en'");
    if (!updatedColumns.includes('license_enabled')) {
      db.exec(`ALTER TABLE applications ADD COLUMN license_enabled INTEGER NOT NULL DEFAULT 0;
        UPDATE applications SET license_enabled=1 WHERE approval_status='approved' AND revoked_at IS NULL`);
    }
    if (!updatedColumns.includes('license_reason')) db.exec("ALTER TABLE applications ADD COLUMN license_reason TEXT NOT NULL DEFAULT ''");
    if (!updatedColumns.includes('license_changed_at')) db.exec('ALTER TABLE applications ADD COLUMN license_changed_at TEXT');
    if (!updatedColumns.includes('license_checked_at')) db.exec('ALTER TABLE applications ADD COLUMN license_checked_at TEXT');
    if (schemaVersion < 3 && !columns.includes('license_enabled')) db.exec(`UPDATE applications SET license_enabled=
      CASE WHEN approval_status='approved' AND revoked_at IS NULL THEN 1 ELSE 0 END`);
    db.exec('PRAGMA user_version = 3');
  });
  const seal = value => {
    const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return [nonce, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
  };
  const unseal = value => {
    const [nonce, tag, data] = value.split('.').map(part => Buffer.from(part, 'base64url'));
    const cipher = createDecipheriv('aes-256-gcm', key, nonce);
    cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'));
  };
  const available = Object.keys(permissions).filter(permission => edition === 'provider' || !permission.startsWith('fleet.'));
  const role = id => {
    const row = statement('SELECT * FROM roles WHERE id = ?').get(id);
    return row ? { id: row.id, name: row.name, builtin: Boolean(row.builtin), updatedAt: row.updated_at,
      permissions: statement('SELECT permission FROM role_permissions WHERE role_id = ? ORDER BY permission').all(id).map(item => item.permission) } : null;
  };
  const user = id => {
    const row = statement('SELECT * FROM users WHERE id = ?').get(id);
    if (!row) return null;
    const roleIds = statement('SELECT role_id FROM user_roles WHERE user_id = ? ORDER BY role_id').all(id).map(item => item.role_id);
    const granted = row.superadmin ? available : [...new Set(roleIds.flatMap(roleId => role(roleId).permissions))].sort();
    return { id: row.id, username: row.username, passwordHash: row.password_hash, enabled: Boolean(row.enabled),
      superadmin: Boolean(row.superadmin), mustChangePassword: Boolean(row.must_change), sessionVersion: row.session_version,
      roleIds, permissions: granted, createdAt: row.created_at };
  };
  const publicUser = value => {
    const { passwordHash, sessionVersion, ...visible } = value;
    return visible;
  };
  const checkPermissions = (actor, values) => {
    if (!Array.isArray(values) || values.length > available.length || new Set(values).size !== values.length
      || values.some(value => typeof value !== 'string' || !available.includes(value))) throw controlError('Select valid, distinct module permissions.');
    for (const permission of values) {
      if (!actor.permissions.includes(permission)) throw controlError('You cannot grant permissions you do not have.', 403);
      if (permissions[permission].some(required => !values.includes(required))) throw controlError(`Missing prerequisite permission for ${permission}.`);
    }
  };
  const checkRoles = (actor, ids) => {
    if (!Array.isArray(ids) || ids.length > 32 || new Set(ids).size !== ids.length) throw controlError('Select distinct role IDs.');
    for (const id of ids) {
      const value = typeof id === 'string' && role(id);
      if (!value) throw controlError('Role not found.');
      checkPermissions(actor, value.permissions);
    }
  };
  const roleName = name => {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 64 || /[\u0000-\u001f\u007f]/.test(name)) throw controlError('Use a role name of 1-64 characters.');
    return name.trim();
  };
  const saveRolePermissions = (id, values) => {
    statement('DELETE FROM role_permissions WHERE role_id = ?').run(id);
    for (const permission of values) statement('INSERT INTO role_permissions VALUES(?,?)').run(id, permission);
  };
  const currentEdition = setting('edition');
  if (currentEdition && currentEdition !== edition) throw new Error('Control database edition differs from this installation.');
  if (!currentEdition) transaction(() => {
    set('edition', edition);
    set('serviceSeconds', 0); set('activeSeconds', 0); set('resourceSignal', null);
    const defaults = [
      ['viewer', 'Consumption viewer', ['consumption.view', 'alerts.view', 'installation.view']],
      ['operator', 'Alert operator', ['consumption.view', 'alerts.view', 'alerts.edit', 'assistant.view', 'exports.view', 'installation.view']],
      ['administrator', 'Company administrator', available.filter(value => !value.startsWith('fleet.'))],
    ];
    for (const [id, name, values] of defaults) {
      statement('INSERT INTO roles VALUES(?,?,1,?)').run(id, name, at());
      saveRolePermissions(id, values);
    }
    statement('INSERT INTO users(id,username,password_hash,superadmin,must_change,created_at) VALUES(?,?,?,1,?,?)')
      .run(randomUUID(), bootstrap.username, bootstrap.passwordHash, bootstrap.mustChangePassword ? 1 : 0, at());
  });
  if (installation) {
    if (edition !== 'customer' || !idPattern.test(installation.id)) throw new Error('Company enrollment requires a customer installation ID.');
    const url = providerUrl(installation.providerUrl, installation.production);
    const previous = setting('installation');
    if (previous && (previous.id !== installation.id || previous.providerUrl !== url)) throw new Error('Company enrollment differs from the existing database.');
    if (!previous) set('installation', { id: installation.id, providerUrl: url, instanceNonce: secret(),
      reportingEnabled: Boolean(installation.reportingEnabled), activatedAt: null, credential: null,
      sequence: 0, lastSync: null, lastError: null });
  }
  let lastActivity = null, closed = false;
  const application = id => statement('SELECT * FROM applications WHERE id = ?').get(id);
  const visibleApplication = row => ({
    id: row.id, companyName: row.company_name, location: row.location, useCase: row.use_case, startAt: row.start_at,
    contactName: row.contact_name, contactEmail: row.contact_email, submittedAt: row.submitted_at,
    expiresAt: row.expires_at, version: row.version, downloadCount: row.download_count, downloadedAt: row.downloaded_at,
    approvalStatus: row.approval_status, reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by ? user(row.reviewed_by)?.username || row.reviewed_by : null, reviewNote: row.review_note,
    activatedAt: row.activated_at, revokedAt: row.revoked_at, reportingEnabled: Boolean(row.telemetry_enabled),
    consentAt: row.consent_at, consentPolicy: row.consent_policy, lastSeen: row.last_seen,
    serviceSeconds: row.service_seconds, activeSeconds: row.active_seconds, language: row.language,
    licenseEnabled: row.approval_status === 'approved' && Boolean(row.license_enabled) && !row.revoked_at, licenseReason: row.license_reason,
    licenseChangedAt: row.license_changed_at, licenseCheckedAt: row.license_checked_at,
    features: row.features ? JSON.parse(row.features) : null, resources: row.resources ? JSON.parse(row.resources) : null,
    state: row.revoked_at ? 'revoked' : row.approval_status === 'pending' ? 'pending_approval'
      : row.approval_status === 'rejected' ? 'rejected' : !row.license_enabled ? 'license_disabled'
        : !row.activated_at ? (Date.parse(row.expires_at) <= clock() ? 'expired' : row.download_count ? 'downloaded' : 'ready')
      : !row.telemetry_enabled ? 'reporting_disabled' : !row.last_seen ? 'activated'
        : clock() - Date.parse(row.last_seen) <= 15 * 60000 ? 'online' : 'stale',
  });
  const privateApplication = (id, downloadKey) => {
    const row = application(id);
    if (!row || !secretPattern.test(downloadKey || '') || !matches(downloadKey, row.receipt_hash)) throw controlError('The private application link is invalid.', 404);
    if (row.revoked_at) throw controlError('This download has been revoked.', 410);
    return row;
  };
  const downloadBundle = row => {
    if (row.approval_status !== 'approved') throw controlError(row.approval_status === 'rejected'
      ? 'This application was rejected. Submit a new application or contact the provider.'
      : 'This application is awaiting administrator approval. Download is not permitted yet.', 403);
    if (Date.parse(row.expires_at) <= clock()) throw controlError('The private download link has expired. Request a new company package.', 410);
    if (row.activated_at || !row.bootstrap_ciphertext) throw controlError('This installation is already activated. Initial credentials are no longer downloadable.', 410);
    return unseal(row.bootstrap_ciphertext);
  };
  const authenticateReporter = (id, token, instanceNonce) => {
    const row = application(id);
    if (!row || row.revoked_at || row.approval_status !== 'approved' || !row.activated_at || !secretPattern.test(token || '') || !matches(token, row.credential_hash)
      || instanceNonce !== row.instance_nonce) throw controlError('Installation reporting authorization was rejected.', 403);
    return row;
  };
  return {
    edition, availablePermissions: available, user, publicUser, licensePublicKey: licenseIssuer.publicKey,
    userByName: name => {
      const row = statement('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(name);
      return row ? user(row.id) : null;
    },
    listUsers: () => statement('SELECT id FROM users ORDER BY username').all().map(row => publicUser(user(row.id))),
    listRoles: () => statement('SELECT id FROM roles ORDER BY builtin DESC, name').all().map(row => role(row.id)),
    audit: () => statement('SELECT occurred_at AS occurredAt, actor, action, target FROM audit ORDER BY occurred_at DESC LIMIT 100').all(),
    createUser(actor, values, passwordHash) {
      if (typeof values.username !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(values.username)) throw controlError('Use a username of 1-64 simple characters.');
      checkRoles(actor, values.roleIds);
      if (statement('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(values.username)) throw controlError('That username is already in use.', 409);
      if (statement('SELECT COUNT(*) AS count FROM users').get().count >= 2000) throw controlError('The user limit has been reached.', 409);
      parsePortalVerifier(passwordHash);
      const id = randomUUID();
      transaction(() => {
        statement('INSERT INTO users(id,username,password_hash,created_at) VALUES(?,?,?,?)').run(id, values.username, passwordHash, at());
        for (const roleId of values.roleIds) statement('INSERT INTO user_roles VALUES(?,?)').run(id, roleId);
        audit(actor.id, 'user.created', id);
      });
      return publicUser(user(id));
    },
    updateUser(actor, id, values) {
      const target = user(id);
      if (!target) throw controlError('User not found.', 404);
      if (target.superadmin || target.id === actor.id) throw controlError('The bootstrap superadmin and your own access cannot be changed here.', 403);
      if (typeof values.enabled !== 'boolean') throw controlError('An explicit enabled value is required.');
      checkRoles(actor, target.roleIds); checkRoles(actor, values.roleIds);
      transaction(() => {
        statement('UPDATE users SET enabled = ?, session_version = session_version + 1 WHERE id = ?').run(values.enabled ? 1 : 0, id);
        statement('DELETE FROM user_roles WHERE user_id = ?').run(id);
        for (const roleId of values.roleIds) statement('INSERT INTO user_roles VALUES(?,?)').run(id, roleId);
        audit(actor.id, 'user.updated', id);
      });
      return publicUser(user(id));
    },
    resetPassword(actor, id, passwordHash) {
      const target = user(id);
      if (!target) throw controlError('User not found.', 404);
      if (target.superadmin || target.id === actor.id) throw controlError('Superadmins must change their own password in Account.', 403);
      checkRoles(actor, target.roleIds); parsePortalVerifier(passwordHash);
      statement('UPDATE users SET password_hash = ?, must_change = 1, session_version = session_version + 1 WHERE id = ?').run(passwordHash, id);
      audit(actor.id, 'user.password_reset', id);
    },
    changePassword(id, passwordHash) {
      parsePortalVerifier(passwordHash);
      statement('UPDATE users SET password_hash = ?, must_change = 0, session_version = session_version + 1 WHERE id = ?').run(passwordHash, id);
      audit(id, 'user.password_changed', id);
      return user(id);
    },
    createRole(actor, values) {
      const name = roleName(values.name); checkPermissions(actor, values.permissions);
      if (statement('SELECT id FROM roles WHERE name = ? COLLATE NOCASE').get(name)) throw controlError('That role name is already in use.', 409);
      if (statement('SELECT COUNT(*) AS count FROM roles').get().count >= 128) throw controlError('The role limit has been reached.', 409);
      const id = randomUUID();
      transaction(() => {
        statement('INSERT INTO roles VALUES(?,?,0,?)').run(id, name, at());
        saveRolePermissions(id, values.permissions); audit(actor.id, 'role.created', id);
      });
      return role(id);
    },
    updateRole(actor, id, values) {
      const target = role(id);
      if (!target) throw controlError('Role not found.', 404);
      if (target.builtin || (!actor.superadmin && actor.roleIds.includes(id))) throw controlError('Built-in roles and your own role are protected. Create a custom role instead.', 403);
      const name = roleName(values.name);
      checkPermissions(actor, target.permissions); checkPermissions(actor, values.permissions);
      if (statement('SELECT id FROM roles WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id)) throw controlError('That role name is already in use.', 409);
      transaction(() => {
        statement('UPDATE roles SET name = ?, updated_at = ? WHERE id = ?').run(name, at(), id);
        saveRolePermissions(id, values.permissions); audit(actor.id, 'role.updated', id);
      });
      return role(id);
    },
    submitApplication(values, bundle = null, version = null) {
      if (edition !== 'provider') throw controlError('Company applications are not available on customer installations.', 404);
      if (bundle && (!idPattern.test(bundle.installationId) || !codePattern.test(bundle.activationCode) || !versionPattern.test(version || ''))) {
        throw controlError('Invalid company installation bundle.');
      }
      const timestamp = at(), id = bundle?.installationId || randomUUID(), downloadKey = secret();
      return transaction(() => {
        statement(`INSERT INTO applications(id,company_name,location,use_case,start_at,contact_name,contact_email,submitted_at,
          receipt_hash,telemetry_enabled,consent_policy,consent_at,language)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, values.companyName, values.location, values.useCase,
          values.startAt, values.contactName, values.contactEmail, timestamp, digest(downloadKey),
          values.telemetryConsent ? 1 : 0, reportingPolicy, timestamp, values.language || 'en');
        if (bundle) statement(`UPDATE applications SET approval_status='approved',expires_at=?,bootstrap_ciphertext=?,
          version=?,activation_hash=?,license_enabled=1,license_changed_at=? WHERE id=?`)
          .run(new Date(clock() + 7 * 86400000).toISOString(), seal(bundle), version, digest(bundle.activationCode), timestamp, id);
        audit('applicant', bundle ? 'application.package_issued' : 'application.submitted', id);
        return { id, downloadKey };
      });
    },
    approve(actor, id, bundle, version) {
      return transaction(() => {
        const row = application(id);
        if (!row) throw controlError('Application not found.', 404);
        if (row.revoked_at) throw controlError('This application has been revoked.', 410);
        if (row.approval_status === 'approved') return visibleApplication(row);
        if (row.approval_status !== 'pending') throw controlError('Only a pending application can be approved.', 409);
        if (bundle.installationId !== id || !codePattern.test(bundle.activationCode) || !versionPattern.test(version)) throw controlError('Invalid approved installation bundle.');
        const timestamp = at(), expiresAt = new Date(clock() + 7 * 86400000).toISOString();
        statement(`UPDATE applications SET approval_status='approved',reviewed_at=?,reviewed_by=?,
          expires_at=?,bootstrap_ciphertext=?,version=?,activation_hash=?,license_enabled=1,license_changed_at=? WHERE id=?`)
          .run(timestamp, actor.id, expiresAt, seal(bundle), version, digest(bundle.activationCode), timestamp, id);
        audit(actor.id, 'application.approved', id);
        return visibleApplication(application(id));
      });
    },
    reject(actor, id, note) {
      if (typeof note !== 'string' || note.trim().length > 500 || /[\u0000-\u001f\u007f]/.test(note)) throw controlError('Use a review note of at most 500 characters.');
      return transaction(() => {
        const row = application(id);
        if (!row) throw controlError('Application not found.', 404);
        if (row.revoked_at) throw controlError('This application has been revoked.', 410);
        if (row.approval_status === 'rejected') return visibleApplication(row);
        if (row.approval_status !== 'pending') throw controlError('Only a pending application can be rejected. Revoke an approved grant instead.', 409);
        statement("UPDATE applications SET approval_status='rejected',reviewed_at=?,reviewed_by=?,review_note=? WHERE id=?")
          .run(at(), actor.id, note.trim(), id);
        audit(actor.id, 'application.rejected', id);
        return visibleApplication(application(id));
      });
    },
    receipt(id, downloadKey) {
      const row = privateApplication(id, downloadKey);
      return { application: visibleApplication(row), bundle: row.approval_status === 'approved' ? downloadBundle(row) : null };
    },
    download(id, downloadKey) {
      const row = privateApplication(id, downloadKey);
      return { bundle: downloadBundle(row), application: visibleApplication(row) };
    },
    downloadFinished(id) {
      statement('UPDATE applications SET download_count=download_count+1, downloaded_at=? WHERE id=?').run(at(), id);
      audit('download', 'package.response_completed', id);
    },
    applications(page = 1) {
      const total = statement('SELECT COUNT(*) AS count FROM applications').get().count;
      const rows = statement('SELECT * FROM applications ORDER BY submitted_at DESC,id LIMIT 20 OFFSET ?').all((page - 1) * 20);
      const timestamp = new Date(clock() - 15 * 60000).toISOString();
      const summary = statement(`SELECT COUNT(*) AS applications, COALESCE(SUM(download_count),0) AS downloads,
        COALESCE(SUM(CASE WHEN license_enabled=1 AND revoked_at IS NULL THEN 1 ELSE 0 END),0) AS licensed,
        COALESCE(SUM(CASE WHEN approval_status='pending' AND revoked_at IS NULL THEN 1 ELSE 0 END),0) AS pending,
        COUNT(activated_at) AS activated,
        COALESCE(SUM(CASE WHEN revoked_at IS NULL AND activated_at IS NOT NULL AND telemetry_enabled=1 AND last_seen>=? THEN 1 ELSE 0 END),0) AS online
        FROM applications`).get(timestamp);
      return { items: rows.map(visibleApplication), total, page, pageSize: 20, summary };
    },
    revoke(actor, id) {
      if (!application(id)) throw controlError('Application not found.', 404);
      statement('UPDATE applications SET revoked_at=?,bootstrap_ciphertext=NULL WHERE id=?').run(at(), id);
      audit(actor.id, 'installation.revoked', id);
    },
    setLicense(actor, id, enabled, reason = '') {
      if (typeof enabled !== 'boolean' || typeof reason !== 'string' || reason.trim().length > 500
        || /[\u0000-\u001f\u007f]/.test(reason)) throw controlError('Choose an explicit license state and a reason of at most 500 characters.');
      return transaction(() => {
        const row = application(id);
        if (!row) throw controlError('Application not found.', 404);
        if (row.revoked_at || row.approval_status !== 'approved') throw controlError('This legacy application needs a new package before licensing can be changed.', 409);
        statement('UPDATE applications SET license_enabled=?,license_reason=?,license_changed_at=? WHERE id=?')
          .run(enabled ? 1 : 0, enabled ? '' : reason.trim(), at(), id);
        audit(actor.id, enabled ? 'license.enabled' : 'license.disabled', id);
        return visibleApplication(application(id));
      });
    },
    validateLicense(id, token, values) {
      const row = authenticateReporter(id, token, values.instanceNonce);
      if (!versionPattern.test(values.version || '') || !secretPattern.test(values.challenge || '')) throw controlError('Provide a valid installation version and license challenge.');
      statement('UPDATE applications SET license_checked_at=? WHERE id=?').run(at(), id);
      const result = { installationId: id, instanceNonce: values.instanceNonce, challenge: values.challenge, enabled: Boolean(row.license_enabled),
        reason: row.license_enabled ? '' : row.license_reason, checkedAt: at(),
        checkAfterSeconds: licenseCheckSeconds, ttlSeconds: licenseTtlSeconds, policy: licensePolicy };
      return { ...result, signature: licenseIssuer.sign(result) };
    },
    activate(id, code, instanceNonce, version) {
      const row = application(id);
      if (!row || row.revoked_at || row.approval_status !== 'approved' || !codePattern.test(code || '') || !matches(code, row.activation_hash)) throw controlError('The activation code is invalid, unapproved or revoked.', 401);
      if (!row.license_enabled) throw controlError('The provider has disabled this license. Submit a new application with more supporting information or contact the provider.', 403);
      if (!secretPattern.test(instanceNonce) || !versionPattern.test(version)) throw controlError('Provide a valid installation identity and version.');
      if (row.activated_at && row.instance_nonce !== instanceNonce) throw controlError('This activation code is bound to another installation.', 409);
      const credential = createHmac('sha256', key).update(`reporting:${id}:${instanceNonce}`).digest('base64url');
      if (!row.activated_at) transaction(() => {
        statement('UPDATE applications SET activated_at=?,instance_nonce=?,credential_hash=?,bootstrap_ciphertext=NULL WHERE id=?')
          .run(at(), instanceNonce, digest(credential), id);
        audit('installation', 'installation.activated', id);
      });
      return { activated: true, activatedAt: application(id).activated_at, credential,
        reportingEnabled: Boolean(application(id).telemetry_enabled), intervalSeconds: 300, policy: reportingPolicy };
    },
    report(id, token, values) {
      const row = authenticateReporter(id, token, values.instanceNonce);
      if (!row.telemetry_enabled) throw controlError('Continuous reporting consent is disabled.', 403);
      if (values.sequence <= row.sequence || values.serviceSeconds < row.service_seconds || values.activeSeconds < row.active_seconds) {
        throw controlError('A fresh sequence and non-decreasing usage counters are required.', 409);
      }
      statement(`UPDATE applications SET sequence=?,last_seen=?,version=?,service_seconds=?,active_seconds=?,features=?,resources=? WHERE id=?`)
        .run(values.sequence, at(), values.version, values.serviceSeconds, values.activeSeconds,
          JSON.stringify(values.features), JSON.stringify(values.resources), id);
      return { accepted: true, receivedAt: at(), sequence: values.sequence };
    },
    reportingConsent(id, token, values) {
      const row = authenticateReporter(id, token, values.instanceNonce);
      if (!Number.isSafeInteger(values.sequence) || values.sequence <= row.sequence) {
        throw controlError('A fresh reporting consent sequence is required.', 409);
      }
      statement('UPDATE applications SET telemetry_enabled=?,consent_at=?,consent_policy=?,sequence=? WHERE id=?')
        .run(values.enabled ? 1 : 0, at(), reportingPolicy, values.sequence, id);
      audit('installation', values.enabled ? 'reporting.consent_granted' : 'reporting.consent_withdrawn', id);
      return { reportingEnabled: values.enabled, policy: reportingPolicy };
    },
    localInstallation: () => {
      const value = setting('installation');
      if (!value) return null;
      const { credential, instanceNonce, ...visible } = value;
      return { ...visible, serviceSeconds: Math.floor(setting('serviceSeconds', 0)),
        activeSeconds: Math.floor(setting('activeSeconds', 0)), resources: setting('resourceSignal') };
    },
    installationSecret: () => {
      const value = setting('installation');
      return value ? { ...value, credential: value.credential ? unseal(value.credential).token : null } : null;
    },
    saveActivation(result) {
      const value = setting('installation');
      if (!value || !secretPattern.test(result.credential)) throw new Error('Provider returned an invalid reporting credential.');
      set('installation', { ...value, credential: seal({ token: result.credential }), activatedAt: result.activatedAt,
        reportingEnabled: result.reportingEnabled, lastError: null, lastSync: at() });
      audit('superadmin', 'local.activated', value.id);
    },
    setLocalReporting(enabled, pending = false) {
      const value = setting('installation');
      if (!value) throw controlError('This installation has no company enrollment.', 409);
      set('installation', { ...value, reportingEnabled: enabled, consentPending: pending });
      audit('superadmin', enabled ? 'local.reporting_enabled' : 'local.reporting_disabled', value.id);
    },
    reportResult(error = null) {
      const value = setting('installation');
      if (value) set('installation', { ...value, lastError: error,
        lastSync: error ? value.lastSync : at() });
    },
    nextSequence() {
      const value = setting('installation');
      if (!value) throw new Error('Company enrollment is missing.');
      const sequence = value.sequence + 1;
      set('installation', { ...value, sequence });
      return sequence;
    },
    recordRuntime(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Invalid service duration.');
      set('serviceSeconds', setting('serviceSeconds', 0) + seconds);
    },
    recordActivity() {
      const tick = clock();
      if (lastActivity !== null && tick >= lastActivity && tick - lastActivity <= 45000) {
        set('activeSeconds', setting('activeSeconds', 0) + (tick - lastActivity) / 1000);
      }
      lastActivity = tick;
    },
    resourceSignal(signal) { set('resourceSignal', signal); },
    health() { statement('SELECT COUNT(*) FROM settings').get(); return 'connected'; },
    close() { if (!closed) { closed = true; db.close(); key.fill(0); } },
  };
}
