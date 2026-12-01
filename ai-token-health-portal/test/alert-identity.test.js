import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertCredential, createFabricCredential } from '../alert-identity.js';

function fixture() {
  const calls = [];
  const types = Object.fromEntries(['ClientCertificateCredential', 'DefaultAzureCredential', 'ManagedIdentityCredential']
    .map(name => [name, class { constructor(...args) { calls.push({ name, args }); } }]));
  return { calls, types };
}
test('SQL certificate hosting tenant is independent of customer and Azure monitoring identities', () => {
  const mock = fixture();
  const env = {
    NODE_ENV: 'production', ALERT_TENANT_ID: 'customer-tenant',
    ALERT_SQL_AUTH_TENANT_ID: 'fabric-hosting-tenant',
    ALERT_SQL_CLIENT_ID: 'fabric-runtime', ALERT_SQL_CERTIFICATE_PATH: '/protected/fabric.pem',
    ALERT_MONITOR_CLIENT_ID: 'monitor-runtime', ALERT_MONITOR_CERTIFICATE_PATH: '/protected/monitor.pem',
    AZURE_TENANT_ID: 'unrelated', AZURE_CLIENT_ID: 'unrelated', AZURE_CLIENT_SECRET: 'unrelated-fixture'
  };
  createAlertCredential(env, 'sql', mock.types);
  createAlertCredential(env, 'monitor', mock.types);
  assert.deepEqual(mock.calls, [
    { name: 'ClientCertificateCredential', args: ['fabric-hosting-tenant', 'fabric-runtime', '/protected/fabric.pem'] },
    { name: 'ClientCertificateCredential', args: ['customer-tenant', 'monitor-runtime', '/protected/monitor.pem'] }
  ]);
});
test('production uses only the explicitly selected managed identity, never development credential fallback', () => {
  const mock = fixture();
  createAlertCredential({ NODE_ENV: 'production', ALERT_SQL_CLIENT_ID: 'sql-managed' }, 'sql', mock.types);
  createAlertCredential({ NODE_ENV: 'production' }, 'monitor', mock.types);
  assert.deepEqual(mock.calls, [
    { name: 'ManagedIdentityCredential', args: [{ clientId: 'sql-managed' }] },
    { name: 'ManagedIdentityCredential', args: [{}] }
  ]);
});
test('incomplete certificate configuration fails explicitly instead of falling back to another identity', () => {
  const mock = fixture();
  for (const role of ['sql', 'monitor']) {
    const prefix = role === 'sql' ? 'ALERT_SQL' : 'ALERT_MONITOR';
    assert.throws(() => createAlertCredential({ [`${prefix}_CERTIFICATE_PATH`]: '/protected/fixture.pem' }, role, mock.types), /requires its tenant and client ID/);
    assert.throws(() => createAlertCredential({
      [`${prefix}_CERTIFICATE_PATH`]: '/protected/fixture.pem', ALERT_TENANT_ID: 'tenant'
    }, role, mock.types), /requires its tenant and client ID/);
  }
  assert.equal(mock.calls.length, 0);
});
test('local development remains tenant-scoped and the SQL tenant never leaks into monitor authentication', () => {
  const mock = fixture();
  const env = { ALERT_TENANT_ID: 'customer', ALERT_SQL_AUTH_TENANT_ID: 'fabric', ALERT_SQL_CLIENT_ID: 'sql-managed' };
  createAlertCredential(env, 'sql', mock.types);
  createAlertCredential(env, 'monitor', mock.types);
  assert.deepEqual(mock.calls, [
    { name: 'DefaultAzureCredential', args: [{ tenantId: 'fabric', managedIdentityClientId: 'sql-managed' }] },
    { name: 'DefaultAzureCredential', args: [{ tenantId: 'customer', managedIdentityClientId: undefined }] }
  ]);
  assert.throws(() => createAlertCredential(env, 'other', mock.types), /Unsupported alert identity/);
});

test('explicit usage-reader runtime authentication cannot fall back to a developer account or unrelated standard SDK identity', () => {
  const mock = fixture();
  const env = { FABRIC_SQL_AUTH_MODE: 'certificate', FABRIC_SQL_AUTH_TENANT_ID: 'fabric',
    FABRIC_SQL_CLIENT_ID: 'usage', FABRIC_SQL_CERTIFICATE_PATH: '/private/runtime.pem',
    AZURE_CLIENT_SECRET: 'unrelated-fixture-secret' };
  createFabricCredential(env, mock.types);
  createFabricCredential({ FABRIC_SQL_AUTH_MODE: 'managed-identity', FABRIC_SQL_CLIENT_ID: 'managed' }, mock.types);
  assert.deepEqual(mock.calls, [
    { name: 'ClientCertificateCredential', args: ['fabric', 'usage', '/private/runtime.pem'] },
    { name: 'ManagedIdentityCredential', args: [{ clientId: 'managed' }] }
  ]);
  assert.throws(() => createFabricCredential({ FABRIC_SQL_AUTH_MODE: 'certificate' }, mock.types), /requires its tenant/);
  assert.throws(() => createFabricCredential({ FABRIC_SQL_AUTH_MODE: 'managed-identity', FABRIC_SQL_CERTIFICATE_PATH: '/other.pem' }, mock.types), /must not use a certificate/);
  assert.throws(() => createFabricCredential({ FABRIC_SQL_AUTH_MODE: 'azure-cli' }, mock.types), /must be/);
});
