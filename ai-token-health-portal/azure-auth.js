import { randomBytes, createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';

export const tenantPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const consumerTenant = '9188040d-6c67-4c5b-b112-36a304b66dad';
const scopes = 'openid profile offline_access https://management.azure.com/user_impersonation';
const random = () => randomBytes(32).toString('base64url');
const failure = (message, status = 400) => Object.assign(new Error(message), { status });

export function azureAuthConfigured(env) {
  return Boolean(env.AZURE_PORTAL_CLIENT_ID && env.AZURE_PORTAL_ORIGIN
    && env.AZURE_PORTAL_PRIVATE_KEY_PATH && env.AZURE_PORTAL_CERTIFICATE_PATH);
}

export function validateLoginIdentity(payload, { clientId, nonce, tenant, now = Date.now() }) {
  if (!tenantPattern.test(payload.tid || '') || payload.tid.toLowerCase() === consumerTenant
    || payload.iss !== `https://login.microsoftonline.com/${payload.tid}/v2.0`
    || payload.aud !== clientId || payload.nonce !== nonce || !payload.oid
    || !tenantPattern.test(payload.oid) || !Number.isFinite(payload.exp) || payload.exp * 1000 <= now
    || (tenant !== 'organizations' && payload.tid.toLowerCase() !== tenant.toLowerCase())) {
    throw failure('The Microsoft sign-in identity could not be validated.', 401);
  }
  return { tenantId: payload.tid, objectId: payload.oid, name: payload.name || 'Microsoft Entra account' };
}

export function createAzureAuth({ env, basePath = '', fetcher = fetch, verifyIdToken, signAssertion, clock = Date.now, logger = console }) {
  const configured = azureAuthConfigured(env);
  const personalTenantId = env.AZURE_PORTAL_PERSONAL_TENANT_ID || null;
  if (personalTenantId && (!tenantPattern.test(personalTenantId) || personalTenantId.toLowerCase() === consumerTenant)) {
    throw new Error('AZURE_PORTAL_PERSONAL_TENANT_ID must be the Azure subscription Entra directory, not the consumer directory.');
  }
  const origin = configured ? new URL(env.AZURE_PORTAL_ORIGIN) : null;
  if (origin && (origin.pathname !== '/' || origin.search || origin.hash
    || (origin.protocol !== 'https:' && !(env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(origin.hostname))))) {
    throw new Error('AZURE_PORTAL_ORIGIN must be the HTTPS site origin (without a path).');
  }
  const secure = origin?.protocol === 'https:';
  const cookiePrefix = secure ? '__Secure-' : '';
  const sessionCookie = `${cookiePrefix}aict-session`;
  const loginCookie = `${cookiePrefix}aict-login`;
  const callback = origin ? `${origin.origin}${basePath}/api/azure/callback` : null;
  const transactions = new Map();
  const sessions = new Map();
  const jwks = configured && !verifyIdToken ? createRemoteJWKSet(new URL('https://login.microsoftonline.com/organizations/discovery/v2.0/keys')) : null;
  let key;
  let thumbprint;
  if (configured && !signAssertion) {
    key = importPKCS8(readFileSync(env.AZURE_PORTAL_PRIVATE_KEY_PATH, 'utf8'), 'RS256');
    const certificate = new X509Certificate(readFileSync(env.AZURE_PORTAL_CERTIFICATE_PATH));
    if (Date.parse(certificate.validTo) <= clock()) throw new Error('The portal login certificate has expired.');
    thumbprint = createHash('sha1').update(certificate.raw).digest('base64url');
  }
  const cookie = (res, name, value, seconds) => res.append('Set-Cookie',
    `${name}=${value}; Path=${basePath || ''}/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`);
  const readCookie = (req, name) => {
    const entries = (req.get('cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(`${name}=`));
    return entries.length === 1 ? entries[0].slice(name.length + 1) : null;
  };
  const prune = () => {
    for (const [id, item] of transactions) if (item.expires <= clock()) transactions.delete(id);
    for (const [id, item] of sessions) if (item.expires <= clock()) sessions.delete(id);
  };
  const current = req => {
    prune();
    const id = readCookie(req, sessionCookie);
    return id ? sessions.get(id) : null;
  };
  const assertion = async url => signAssertion ? signAssertion(url) : new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', x5t: thumbprint })
    .setIssuer(env.AZURE_PORTAL_CLIENT_ID).setSubject(env.AZURE_PORTAL_CLIENT_ID)
    .setAudience(url).setJti(random()).setIssuedAt().setExpirationTime('5m').sign(await key);
  const exchange = async (tenant, values) => {
    const url = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;
    const response = await fetcher(url, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.AZURE_PORTAL_CLIENT_ID, scope: scopes, redirect_uri: callback,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: await assertion(url), ...values
      })
    });
    const body = await response.json();
    if (!response.ok || typeof body.access_token !== 'string' || !body.access_token
      || !Number.isFinite(Number(body.expires_in)) || Number(body.expires_in) <= 0) {
      logger.warn('Microsoft token exchange rejected', { status: response.status, code: body.error || 'invalid_token_response' });
      throw failure('Microsoft could not authorize Azure access. Sign in again; your tenant may require administrator consent.', 401);
    }
    const granted = typeof body.scope === 'string' ? body.scope.split(' ') : [];
    if (!granted.some(s => s === 'user_impersonation' || s === 'https://management.azure.com/user_impersonation')) {
      throw failure('Microsoft did not grant delegated Azure management access.', 403);
    }
    return body;
  };
  const authorized = (req, res, next) => {
    const session = current(req);
    if (!session) return res.status(401).json({ error: 'Sign in with Microsoft Entra to read your Azure data.' });
    req.azureSession = session;
    next();
  };
  const accessToken = async session => {
    if (session.expires <= clock()) throw failure('Your portal session expired. Sign in again.', 401);
    if (session.tokenExpires > clock() + 60000) return session.accessToken;
    if (!session.refreshToken) throw failure('Your Azure access expired. Sign in again.', 401);
    if (!session.refreshing) session.refreshing = exchange(session.identity.tenantId, {
      grant_type: 'refresh_token', refresh_token: session.refreshToken
    }).then(body => {
      session.accessToken = body.access_token;
      session.refreshToken = body.refresh_token || session.refreshToken;
      session.tokenExpires = clock() + Number(body.expires_in) * 1000;
      return session.accessToken;
    }).finally(() => { session.refreshing = null; });
    return session.refreshing;
  };
  const revoke = (req, res) => {
    const id = readCookie(req, sessionCookie), transaction = readCookie(req, loginCookie);
    if (id) sessions.delete(id);
    if (transaction) transactions.delete(transaction);
    cookie(res, sessionCookie, '', 0);
    cookie(res, loginCookie, '', 0);
  };
  const install = router => {
    router.get('/api/azure/session', (req, res) => {
      const session = current(req);
      res.json({ configured, personalTenantId, authenticated: Boolean(session), identity: session?.identity || null,
        expiresAt: session ? new Date(session.expires).toISOString() : null });
    });
    router.get('/api/azure/login', (req, res, next) => {
      try {
        if (!configured) throw failure('Microsoft Entra login is not configured. Demo remains available.', 503);
        const tenant = req.query.tenant || 'organizations';
        if (typeof tenant !== 'string' || (tenant !== 'organizations' && !tenantPattern.test(tenant))) throw failure('Select a valid Entra tenant.');
        if (tenant.toLowerCase() === consumerTenant) throw failure('Use the Entra directory associated with your personal Azure subscription, not the Microsoft consumer directory.');
        prune();
        if (transactions.size >= 1000 || sessions.size >= 5000) throw failure('Sign-in capacity reached. Retry later.', 429);
        const id = random(), state = random(), nonce = random(), verifier = random();
        transactions.set(id, { state, nonce, verifier, tenant, expires: clock() + 600000 });
        cookie(res, loginCookie, id, 600);
        const url = new URL(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`);
        url.search = new URLSearchParams({
          client_id: env.AZURE_PORTAL_CLIENT_ID, response_type: 'code', response_mode: 'query',
          redirect_uri: callback, scope: scopes, state, nonce, prompt: 'select_account',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'
        }).toString();
        res.redirect(302, url.href);
      } catch (error) { next(error); }
    });
    router.get('/api/azure/callback', async (req, res) => {
      try {
        prune();
        const id = readCookie(req, loginCookie);
        const transaction = id ? transactions.get(id) : null;
        if (id) transactions.delete(id);
        cookie(res, loginCookie, '', 0);
        if (!transaction || typeof req.query.state !== 'string' || req.query.state !== transaction.state) {
          throw failure('Sign-in state expired or did not match. Start sign-in again.', 401);
        }
        if (req.query.error) throw failure('Microsoft sign-in was declined or requires administrator consent.', 401);
        if (typeof req.query.code !== 'string' || !req.query.code) throw failure('Microsoft did not return an authorization code.', 401);
        const body = await exchange(transaction.tenant, { grant_type: 'authorization_code', code: req.query.code, code_verifier: transaction.verifier });
        if (typeof body.id_token !== 'string') throw failure('Microsoft did not return a sign-in identity.', 401);
        const payload = verifyIdToken ? await verifyIdToken(body.id_token)
          : (await jwtVerify(body.id_token, jwks, { audience: env.AZURE_PORTAL_CLIENT_ID, algorithms: ['RS256'] })).payload;
        const identity = validateLoginIdentity(payload, { clientId: env.AZURE_PORTAL_CLIENT_ID, ...transaction, now: clock() });
        const oldId = readCookie(req, sessionCookie);
        if (oldId) sessions.delete(oldId);
        if (sessions.size >= 5000) throw failure('Sign-in capacity reached. Retry later.', 429);
        const sessionId = random();
        sessions.set(sessionId, { identity, accessToken: body.access_token, refreshToken: body.refresh_token,
          tokenExpires: clock() + Number(body.expires_in) * 1000, expires: clock() + 8 * 3600000 });
        cookie(res, sessionCookie, sessionId, 8 * 3600);
        res.redirect(303, `${basePath}/live/`);
      } catch (error) {
        logger.warn('Portal sign-in failed', { status: error.status || 500, code: error.code || error.name });
        const message = error.status ? error.message : 'Microsoft sign-in could not be completed. Retry sign-in.';
        res.redirect(303, `${basePath}/live/?loginError=${encodeURIComponent(message)}`);
      }
    });
    router.post('/api/azure/logout', (req, res) => {
      if (!origin || req.get('origin') !== origin.origin) return res.status(403).json({ error: 'Sign-out must originate from this portal.' });
      const id = readCookie(req, sessionCookie);
      if (id) sessions.delete(id);
      cookie(res, sessionCookie, '', 0);
      res.json({ signedOut: true });
    });
  };
  return { configured, install, authorized, accessToken, revoke };
}
