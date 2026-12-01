import { ClientCertificateCredential, DefaultAzureCredential, ManagedIdentityCredential } from '@azure/identity';

export function createAlertCredential(env, role, types = {
  ClientCertificateCredential, DefaultAzureCredential, ManagedIdentityCredential
}) {
  if (!['sql', 'monitor'].includes(role)) throw new Error('Unsupported alert identity role.');
  const prefix = role === 'sql' ? 'ALERT_SQL' : 'ALERT_MONITOR';
  const tenantId = role === 'sql' ? env.ALERT_SQL_AUTH_TENANT_ID || env.ALERT_TENANT_ID : env.ALERT_TENANT_ID;
  const clientId = env[`${prefix}_CLIENT_ID`];
  const certificatePath = env[`${prefix}_CERTIFICATE_PATH`];
  if (certificatePath) {
    if (!tenantId || !clientId) throw new Error(`${prefix} certificate authentication requires its tenant and client ID.`);
    return new types.ClientCertificateCredential(tenantId, clientId, certificatePath);
  }
  if (env.NODE_ENV === 'production') {
    return new types.ManagedIdentityCredential(clientId ? { clientId } : {});
  }
  return new types.DefaultAzureCredential({ tenantId, managedIdentityClientId: clientId });
}

export function createFabricCredential(env, types = {
  ClientCertificateCredential, DefaultAzureCredential, ManagedIdentityCredential
}) {
  if (!env.FABRIC_SQL_AUTH_MODE) return new types.DefaultAzureCredential();
  if (!['certificate', 'managed-identity'].includes(env.FABRIC_SQL_AUTH_MODE)) {
    throw new Error('FABRIC_SQL_AUTH_MODE must be certificate or managed-identity.');
  }
  if (env.FABRIC_SQL_AUTH_MODE === 'managed-identity') {
    if (env.FABRIC_SQL_CERTIFICATE_PATH) throw new Error('Managed identity must not use a certificate or credential fallback.');
    return new types.ManagedIdentityCredential(env.FABRIC_SQL_CLIENT_ID ? { clientId: env.FABRIC_SQL_CLIENT_ID } : {});
  }
  if (!env.FABRIC_SQL_AUTH_TENANT_ID || !env.FABRIC_SQL_CLIENT_ID || !env.FABRIC_SQL_CERTIFICATE_PATH) {
    throw new Error('Fabric certificate authentication requires its tenant, client ID and certificate path.');
  }
  return new types.ClientCertificateCredential(env.FABRIC_SQL_AUTH_TENANT_ID,
    env.FABRIC_SQL_CLIENT_ID, env.FABRIC_SQL_CERTIFICATE_PATH);
}
