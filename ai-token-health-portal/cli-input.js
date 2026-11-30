export const MAX_INPUT_BYTES = 64 * 1024;
export const FABRIC_SCOPE = 'https://api.fabric.microsoft.com/.default';
export const SQL_SCOPE = 'https://database.windows.net/.default';
export const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const FABRIC_COMMANDS = new Set([
  '--fabric-postprovision', '--fabric-run-analysis', '--fabric-analysis-status'
]);

export class SafeCliError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.name = 'SafeCliError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

export async function readStdin(input, limit = MAX_INPUT_BYTES) {
  const chunks = [];
  let bytes = 0;
  for await (const part of input) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
    bytes += chunk.length;
    if (bytes > limit) {
      input.destroy?.();
      throw new SafeCliError('INPUT_TOO_LARGE', 'Stdin input exceeds the permitted size.');
    }
    chunks.push(chunk);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new SafeCliError('INVALID_INPUT', 'Stdin must be valid UTF-8.');
  }
}

export async function readStdinJson(input) {
  const text = await readStdin(input);
  try {
    return JSON.parse(text);
  } catch {
    throw new SafeCliError('INVALID_JSON', 'Provide one valid JSON object on stdin.');
  }
}

const commonFields = [
  'schemaVersion', 'authenticationTenantId', 'applicationTenantId', 'capacityId',
  'workspaceId', 'workspaceName', 'sqlDatabaseId', 'lakehouseId', 'sqlServer',
  'sqlDatabase', 'sqlPort', 'fabricAccessToken', 'fabricExpiresOnTimestamp',
  'sqlAccessToken', 'sqlExpiresOnTimestamp'
];

export function validateFabricContext(command, input, now = Date.now) {
  if (!FABRIC_COMMANDS.has(command) || !input || Array.isArray(input)
    || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new SafeCliError('INVALID_CONTEXT', 'Provide a versioned Fabric target object.');
  }
  const fields = [...commonFields];
  if (command !== '--fabric-postprovision') fields.push('notebookId');
  if (command === '--fabric-analysis-status') fields.push('jobId');
  if (Object.keys(input).some(key => !fields.includes(key))
    || fields.some(key => !Object.hasOwn(input, key))) {
    throw new SafeCliError('INVALID_CONTEXT', 'Required Fabric context fields are missing or unexpected fields are present.');
  }
  if (input.schemaVersion !== 1 || input.sqlPort !== 1433) {
    throw new SafeCliError('INVALID_CONTEXT', 'schemaVersion must be 1 and sqlPort must be numeric 1433.');
  }
  const result = { ...input };
  for (const key of fields.filter(key => key.endsWith('Id'))) {
    if (typeof result[key] !== 'string' || !GUID.test(result[key])) {
      throw new SafeCliError('INVALID_IDENTIFIER', 'Fabric context identifiers must be UUIDs.');
    }
    result[key] = result[key].toLowerCase();
  }
  for (const [key, max] of [['workspaceName', 256], ['sqlDatabase', 128]]) {
    if (typeof result[key] !== 'string' || !result[key].length || result[key].length > max
      || result[key].trim() !== result[key] || /[\u0000-\u001f\u007f]/.test(result[key])) {
      throw new SafeCliError('INVALID_IDENTIFIER', 'Provide exact, nonempty workspace and SQL database names.');
    }
  }
  if (typeof result.sqlServer !== 'string' || result.sqlServer.length > 253
    || !/^[a-z0-9.-]+$/i.test(result.sqlServer)
    || result.sqlServer.includes('..') || result.sqlServer.startsWith('.') || result.sqlServer.endsWith('.')) {
    throw new SafeCliError('INVALID_SQL_HOST', 'sqlServer must be a bare SQL hostname without a comma, port, scheme or path.');
  }
  result.sqlServer = result.sqlServer.toLowerCase();
  const time = now();
  for (const prefix of ['fabric', 'sql']) {
    const token = result[`${prefix}AccessToken`], expiry = result[`${prefix}ExpiresOnTimestamp`];
    if (typeof token !== 'string' || !token.length || !/^[A-Za-z0-9._~+/=-]+$/.test(token)
      || typeof expiry !== 'number' || !Number.isFinite(expiry) || expiry <= time) {
      throw new SafeCliError('INVALID_TOKEN', 'Provide nonempty bearer tokens and future finite expiry timestamps in milliseconds.');
    }
  }
  return result;
}

export function createDeploymentCredential(context, now = Date.now) {
  let disposed = false;
  return {
    async getToken(scope, options = {}) {
      const prefix = scope === FABRIC_SCOPE ? 'fabric' : scope === SQL_SCOPE ? 'sql' : null;
      if (disposed || !prefix || (options.tenantId !== undefined
        && (typeof options.tenantId !== 'string' || options.tenantId.toLowerCase() !== context.authenticationTenantId))) {
        throw new SafeCliError('CREDENTIAL_SCOPE_DENIED', 'Only the explicitly supplied Fabric and SQL credential scopes are permitted.');
      }
      const expiresOnTimestamp = context[`${prefix}ExpiresOnTimestamp`];
      if (expiresOnTimestamp <= now()) {
        throw new SafeCliError('TOKEN_EXPIRED', 'The supplied deployment credential has expired.');
      }
      return { token: context[`${prefix}AccessToken`], expiresOnTimestamp };
    },
    dispose() {
      disposed = true;
      context.fabricAccessToken = '';
      context.sqlAccessToken = '';
    }
  };
}
