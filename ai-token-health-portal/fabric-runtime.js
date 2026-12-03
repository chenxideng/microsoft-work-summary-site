import { createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createAlertStore } from './alert-store.js';
import { BUSINESS_CONFIGURATION_PERMISSIONS } from './business-configuration-store.js';
import { FABRIC_USAGE_COLUMNS } from './fabric.js';
import { GUID, SafeCliError } from './cli-input.js';
import { normalizeFabricSqlServer } from './setup-fabric.js';

const required = {
  'dbo.alert_rules': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'dbo.alert_events': ['SELECT', 'INSERT'],
  'dbo.alert_observations': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'dbo.alert_evaluations': ['SELECT', 'INSERT', 'DELETE']
};
export function validateRuntimeContext(input) {
  const fields = ['schemaVersion', 'authenticationTenantId', 'applicationTenantId',
    'sqlServer', 'sqlDatabase', 'authentication', 'clientId', 'certificatePath', 'enableUsage'];
  if (input?.schemaVersion === 2) fields.push('enableConfiguration');
  if (!input || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Object.keys(input).length !== fields.length
    || fields.some(key => !Object.hasOwn(input, key)) || ![1, 2].includes(input.schemaVersion)
    || !['certificate', 'managed-identity'].includes(input.authentication)
    || typeof input.enableUsage !== 'boolean'
    || (input.schemaVersion === 2 && typeof input.enableConfiguration !== 'boolean')) {
    throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Provide exactly the versioned runtime connection fields. Only certificate or managed-identity authentication is supported; deployment tokens are not accepted.');
  }
  for (const key of ['authenticationTenantId', 'applicationTenantId']) {
    if (typeof input[key] !== 'string' || !GUID.test(input[key])
      || input[key] === '00000000-0000-0000-0000-000000000000') {
      throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Both runtime authentication and application data tenants must be explicit UUIDs.');
    }
  }
  if (input.clientId !== null && (typeof input.clientId !== 'string' || !GUID.test(input.clientId))) {
    throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Use the approved application or managed identity client ID; use null only for system-assigned managed identity.');
  }
  if (typeof input.sqlDatabase !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_. -]{0,127}$/.test(input.sqlDatabase)
    || input.sqlDatabase.trim() !== input.sqlDatabase) {
    throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Provide the exact SQL database name using letters, digits, spaces, dots, underscores or hyphens.');
  }
  let server;
  try { server = normalizeFabricSqlServer(input.sqlServer); }
  catch { throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Use the verified Fabric SQL hostname, optionally with its standard ,1433 suffix; no other hosts or ports are permitted.'); }
  if (input.authentication === 'certificate') {
    if (!input.clientId || typeof input.certificatePath !== 'string'
      || !input.certificatePath.startsWith('/') || path.posix.normalize(input.certificatePath) !== input.certificatePath
      || /[\u0000-\u001f\u007f"'\\]/.test(input.certificatePath) || input.certificatePath.length > 1024) {
      throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Certificate mode requires an approved application client ID and an absolute Linux path to its protected combined PEM.');
    }
  } else if (input.certificatePath !== null) {
    throw new SafeCliError('INVALID_RUNTIME_CONTEXT', 'Managed identity must not contain a certificate path or fall back to another credential.');
  }
  return { ...input, enableConfiguration: input.schemaVersion === 2 && input.enableConfiguration, sqlServer: server,
    authenticationTenantId: input.authenticationTenantId.toLowerCase(),
    applicationTenantId: input.applicationTenantId.toLowerCase(),
    clientId: input.clientId?.toLowerCase() || null };
}

export function runtimeEnvironment(context) {
  const env = {
    ALERT_SQL_SERVER: context.sqlServer, ALERT_SQL_DATABASE: context.sqlDatabase,
    ALERT_TENANT_ID: context.applicationTenantId, ALERT_SQL_AUTH_TENANT_ID: context.authenticationTenantId,
    ALERT_SQL_CLIENT_ID: context.clientId || '', ALERT_SQL_CERTIFICATE_PATH: context.certificatePath || '',
    FABRIC_RUNTIME_VERIFY_ON_START: 'true', FABRIC_RUNTIME_USAGE_ENABLED: String(context.enableUsage),
    FABRIC_BUSINESS_CONFIG_ENABLED: String(Boolean(context.enableConfiguration))
  };
  if (context.enableUsage) Object.assign(env, {
    FABRIC_SQL_SERVER: context.sqlServer, FABRIC_SQL_DATABASE: context.sqlDatabase,
    FABRIC_SQL_AUTH_MODE: context.authentication, FABRIC_SQL_AUTH_TENANT_ID: context.authenticationTenantId,
    FABRIC_SQL_CLIENT_ID: context.clientId || '', FABRIC_SQL_CERTIFICATE_PATH: context.certificatePath || ''
  });
  return env;
}

export async function verifyRuntimeCertificate(filename, now = Date.now()) {
  try {
    const stat = await lstat(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 128 * 1024
      || (stat.mode & 0o027) !== 0 || ![0, process.getuid?.()].includes(stat.uid)
      || await realpath(filename) !== filename) throw new Error('Unsafe certificate file');
    const pem = await readFile(filename, 'utf8');
    const certificate = new X509Certificate(pem);
    const privateKey = createPrivateKey(pem);
    if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails.modulusLength < 2048
      || !certificate.publicKey.equals(createPublicKey(privateKey))
      || Date.parse(certificate.validFrom) > now || Date.parse(certificate.validTo) <= now + 60000) {
      throw new Error('Invalid certificate or key');
    }
    return { certificateExpiresAt: new Date(certificate.validTo).toISOString() };
  } catch {
    throw new SafeCliError('RUNTIME_CERTIFICATE_INVALID',
      'The service must read a protected, unencrypted combined PEM with a matching RSA private key and currently valid certificate. Use root/service ownership, no other-user access or group writes, and no symlinks. No private key content is returned.', 4);
  }
}

export async function verifyRuntimePermissions(pool, { database, enableUsage = false, enableConfiguration = false } = {}) {
  const objects = { ...required, ...(enableConfiguration ? BUSINESS_CONFIGURATION_PERMISSIONS : {}) };
  const permissionRows = Object.entries(objects).flatMap(([table, permissions]) =>
    permissions.map(permission => `('${table}','${permission}')`)).join(',');
  const response = await pool.request().query(`SELECT DB_NAME() AS database_name, required.object_name,
    required.permission_name, OBJECT_ID(required.object_name, 'U') AS object_id,
    HAS_PERMS_BY_NAME(required.object_name, 'OBJECT', required.permission_name) AS allowed
    FROM (VALUES ${permissionRows}) required(object_name,permission_name);`);
  const rows = response.recordset;
  const expected = Object.entries(objects).flatMap(([table, permissions]) => permissions.map(permission => `${table}:${permission}`));
  if (!Array.isArray(rows) || rows.length !== expected.length
    || new Set(rows.map(row => `${row.object_name}:${row.permission_name}`)).size !== expected.length
    || rows.some(row => row.database_name !== database || !expected.includes(`${row.object_name}:${row.permission_name}`)
      || !row.object_id || row.allowed !== 1)) {
    throw new SafeCliError('RUNTIME_SQL_PERMISSIONS_MISSING',
      'The actual runtime identity lacks the exact database or required table permissions. Initialize alerts.sql and, when requested, business-configuration.sql; grant SQL-item Read to the approved enterprise identity/group and apply the scoped runtime-grants.sql using the application client ID. No permissions were granted by this check.', 4);
  }
  if (enableUsage) {
    try { await pool.request().query(`SELECT TOP (0) ${FABRIC_USAGE_COLUMNS.join(', ')}
      FROM dbo.ai_usage_daily WHERE tenant_id IS NOT NULL AND app_owner_object_id IS NOT NULL;`); }
    catch {
      throw new SafeCliError('RUNTIME_USAGE_VIEW_UNAVAILABLE',
        'The runtime cannot select the complete dbo.ai_usage_daily contract. Connect real ingestion and its view/SELECT permissions first, or omit -EnableUsage. No view or synthetic usage rows were created.', 4);
    }
  }
  return { database: 'connected', alertTables: 4, permissionsVerified: expected.length,
    usageView: enableUsage ? 'ready' : 'not_requested',
    businessConfiguration: enableConfiguration ? 'ready' : 'not_requested', writesPerformed: false };
}

export async function checkFabricRuntime(input, { credential, driver, now = Date.now } = {}) {
  const context = validateRuntimeContext(input);
  const certificate = context.authentication === 'certificate'
    ? await verifyRuntimeCertificate(context.certificatePath, now()) : null;
  const environment = runtimeEnvironment(context);
  const store = createAlertStore({ NODE_ENV: 'production', ...environment },
    { ...(credential ? { credential } : {}), ...(driver ? { driver } : {}) });
  try {
    const result = await store.connect(pool => verifyRuntimePermissions(pool, {
      database: context.sqlDatabase, enableUsage: context.enableUsage, enableConfiguration: context.enableConfiguration
    }));
    return { schemaVersion: context.schemaVersion, authentication: context.authentication, automaticCredentialFallback: false,
      authenticationTenantId: context.authenticationTenantId, applicationTenantId: context.applicationTenantId,
      ...result, ...certificate, environment };
  } catch (error) {
    if (error instanceof SafeCliError) throw error;
    throw new SafeCliError('RUNTIME_SQL_CONNECTION_FAILED',
      'The VM service identity could not authenticate/connect to Fabric SQL. Check the authentication tenant, approved workload identity and public certificate registration, SQL-item Read and tenant SP-group policy, TCP 1433, and the exact database. Administrator tokens and CLI caches are not runtime credentials; no configuration was activated.', 4);
  }
}
