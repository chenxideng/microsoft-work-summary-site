import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const parameters = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();
const passwordValid = value => typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024;
const verifierPattern = /^scrypt\$16384\$8\$1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{86})$/;

export async function hashPortalPassword(password) {
  if (!passwordValid(password)) throw new Error('Provide a password of 1–1024 UTF-8 bytes.');
  const salt = randomBytes(16);
  const key = await derive(password, salt, 64, parameters);
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export function parsePortalVerifier(value) {
  const match = typeof value === 'string' && verifierPattern.exec(value);
  if (!match) throw new Error('PORTAL_LOGIN_PASSWORD_HASH must be a supported scrypt verifier.');
  const salt = Buffer.from(match[1], 'base64url'), key = Buffer.from(match[2], 'base64url');
  if (salt.length !== 16 || key.length !== 64 || salt.toString('base64url') !== match[1] || key.toString('base64url') !== match[2]) {
    throw new Error('PORTAL_LOGIN_PASSWORD_HASH has invalid encoding or lengths.');
  }
  return { salt, key };
}

export function safePortalReturnTo(value, basePath = '') {
  const fallback = `${basePath}/`;
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/') || value.startsWith('//')
    || /[\\\u0000-\u0020\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, 'https://portal.invalid');
    const pathname = value.split(/[?#]/, 1)[0];
    const allowed = [fallback, `${basePath}/index.html`, `${basePath}/live/`, `${basePath}/live`, `${basePath}/live/index.html`,
      `${basePath}/dashboard/`, `${basePath}/dashboard/index.html`, `${basePath}/admin/`, `${basePath}/account/`,
      `${basePath}/configuration/`];
    if (url.origin !== 'https://portal.invalid' || pathname.includes('%') || pathname !== url.pathname || !allowed.includes(url.pathname)) return fallback;
    const sensitive = /^(code|state|id_token|access_token|refresh_token|client_secret|session_state|error_description)$/i;
    if ([...url.searchParams.keys()].some(key => sensitive.test(key)) || /(?:^|[&#])(code|state|id_token|access_token|refresh_token)=/i.test(url.hash)) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return fallback; }
}

export function createPortalAuth({ env, basePath = '', clock = Date.now, hash = derive, store = null,
  sessionMs = 8 * 3600000, maxSessions = 2000, maxBuckets = 2048, maxAttempts = 10,
  attemptWindowMs = 15 * 60000, maxConcurrent = 2 } = {}) {
  if (env.PORTAL_LOGIN_REQUIRED !== undefined && !['', 'true', 'false'].includes(env.PORTAL_LOGIN_REQUIRED)) {
    throw new Error('PORTAL_LOGIN_REQUIRED must be true or false.');
  }
  const enabled = Boolean(env.PORTAL_LOGIN_USERNAME || env.PORTAL_LOGIN_PASSWORD_HASH);
  if ((env.PORTAL_LOGIN_REQUIRED === 'true' || enabled) && (!env.PORTAL_LOGIN_USERNAME || !env.PORTAL_LOGIN_PASSWORD_HASH)) {
    throw new Error('Portal login requires both PORTAL_LOGIN_USERNAME and PORTAL_LOGIN_PASSWORD_HASH.');
  }
  if (enabled && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(env.PORTAL_LOGIN_USERNAME)) {
    throw new Error('PORTAL_LOGIN_USERNAME must be 1–64 simple username characters.');
  }
  const verifier = enabled ? parsePortalVerifier(env.PORTAL_LOGIN_PASSWORD_HASH) : null;
  const configuredOrigin = enabled && env.AZURE_PORTAL_ORIGIN ? new URL(env.AZURE_PORTAL_ORIGIN) : null;
  if (enabled && configuredOrigin && (configuredOrigin.pathname !== '/' || configuredOrigin.search || configuredOrigin.hash || configuredOrigin.username || configuredOrigin.password
    || !['https:', 'http:'].includes(configuredOrigin.protocol)
    || (configuredOrigin.protocol === 'http:' && (env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(configuredOrigin.hostname))))) {
    throw new Error('Portal origin must be an HTTPS origin (HTTP loopback is development-only).');
  }
  const loginPath = `${basePath}/login/`;
  const sessions = new Map(), buckets = new Map();
  let activeHashes = 0;
  const secure = req => configuredOrigin ? configuredOrigin.protocol === 'https:' : req.secure;
  const cookieName = req => `${secure(req) ? '__Secure-' : ''}aict-portal-session`;
  const cookie = (req, res, value, seconds) => res.append('Set-Cookie',
    `${cookieName(req)}=${value}; Path=${basePath}/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure(req) ? '; Secure' : ''}`);
  const cookieId = req => {
    const values = (req.get('cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(`${cookieName(req)}=`));
    const value = values.length === 1 ? values[0].slice(cookieName(req).length + 1) : '';
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  };
  const prune = () => {
    for (const [id, session] of sessions) if (session.expires <= clock()) sessions.delete(id);
    for (const [ip, bucket] of buckets) if (bucket.expires <= clock()) buckets.delete(ip);
  };
  const current = req => {
    prune();
    const id = cookieId(req), session = sessions.get(id);
    if (!session || !store) return session;
    const user = store.user(session.userId);
    if (!user?.enabled || user.sessionVersion !== session.sessionVersion) { sessions.delete(id); return undefined; }
    return { ...session, user };
  };
  const headers = res => res.set({ 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'Referrer-Policy': 'no-referrer' });
  const csrf = (req, res, next) => {
    let expected;
    try { expected = configuredOrigin?.origin || new URL(`${req.protocol}://${req.get('host')}`).origin; } catch { /* Invalid host is rejected below. */ }
    if (!expected || req.get('origin') !== expected || req.get('x-portal-request') !== '1' || !req.is('application/json')
      || (req.get('sec-fetch-site') && !['same-origin', 'none'].includes(req.get('sec-fetch-site')))) {
      return res.status(403).json({ error: 'A same-origin portal request is required.' });
    }
    next();
  };
  const capacity = res => {
    res.set('Retry-After', '60');
    return res.status(429).json({ error: 'Sign-in is temporarily limited. Please try again later.' });
  };
  const beginHash = (req, res) => {
    prune();
    const bucket = buckets.get(req.ip);
    if ((!bucket && buckets.size >= maxBuckets) || (bucket && bucket.count >= maxAttempts)
      || activeHashes >= maxConcurrent || sessions.size >= maxSessions) { capacity(res); return false; }
    buckets.set(req.ip, { count: (bucket?.count || 0) + 1, expires: bucket?.expires || clock() + attemptWindowMs });
    activeHashes++;
    return true;
  };
  const issueSession = (req, res, user = null) => {
    const old = cookieId(req);
    if (old) sessions.delete(old);
    const id = random(), expires = clock() + sessionMs;
    sessions.set(id, { expires, ...(user ? { userId: user.id, sessionVersion: user.sessionVersion } : {}) });
    cookie(req, res, id, Math.floor(sessionMs / 1000));
  };
  const install = (router, { revokeAzure = () => {}, publicConfiguration = () => ({}) } = {}) => {
    router.use('/api/portal', (req, res, next) => { headers(res); next(); });
    router.get('/api/portal/session', (req, res) => {
      const session = enabled ? current(req) : null;
      res.json({ enabled, authenticated: Boolean(session), loginPath, expiresAt: session ? new Date(session.expires).toISOString() : null,
        ...(store ? { accessControl: true, edition: store.edition, user: session ? store.publicUser(session.user) : null,
          ...publicConfiguration() } : {}) });
    });
    router.post('/api/portal/login', csrf, async (req, res, next) => {
      if (!enabled) return res.status(503).json({ error: 'Portal login is not enabled.' });
      const body = req.body;
      if (!body || Array.isArray(body) || Object.keys(body).some(k => !['username', 'password', 'returnTo'].includes(k))
        || typeof body.username !== 'string' || body.username.length < 1 || body.username.length > 64 || !passwordValid(body.password)
        || (body.returnTo !== undefined && typeof body.returnTo !== 'string')) {
        return res.status(400).json({ error: 'Provide a valid username and password.' });
      }
      if (!beginHash(req, res)) return;
      try {
        const user = store ? store.userByName(body.username) : null;
        if (user) req.accessLogIdentity = { id: user.id, username: user.username };
        const selected = user ? parsePortalVerifier(user.passwordHash) : verifier;
        const key = await hash(body.password, selected.salt, 64, parameters);
        const expected = user ? user.username.toLowerCase() : env.PORTAL_LOGIN_USERNAME;
        const nameMatches = timingSafeEqual(digest(store ? body.username.toLowerCase() : body.username), digest(expected));
        if (!timingSafeEqual(key, selected.key) || !nameMatches || (store && !user?.enabled)) return res.status(401).json({ error: 'The username or password is incorrect.' });
        if (sessions.size >= maxSessions) return capacity(res);
        if (store) revokeAzure(req, res);
        issueSession(req, res, user);
        const requested = store && (!body.returnTo || [`${basePath}/`, `${basePath}/index.html`].includes(body.returnTo))
          ? `${basePath}/dashboard/` : body.returnTo;
        const destination = user?.mustChangePassword ? `${basePath}/account/` : safePortalReturnTo(requested, basePath);
        res.json({ authenticated: true, returnTo: destination,
          ...(store ? { mustChangePassword: user.mustChangePassword } : {}) });
      } catch (error) { next(error); }
      finally { activeHashes--; }
    });
    router.post('/api/portal/password', csrf, async (req, res, next) => {
      const session = current(req);
      if (!store || !session) return res.status(401).json({ error: 'An authenticated persistent portal account is required.' });
      const body = req.body;
      if (!body || Array.isArray(body) || Object.keys(body).some(key => !['currentPassword', 'newPassword'].includes(key))
        || !passwordValid(body.currentPassword) || !passwordValid(body.newPassword) || Buffer.byteLength(body.newPassword) < 12
        || body.currentPassword === body.newPassword) return res.status(400).json({ error: 'Provide the current password and a different new password of 12-1024 UTF-8 bytes.' });
      if (!beginHash(req, res)) return;
      try {
        const selected = parsePortalVerifier(session.user.passwordHash);
        const key = await hash(body.currentPassword, selected.salt, 64, parameters);
        if (!timingSafeEqual(key, selected.key)) return res.status(401).json({ error: 'The current password is incorrect.' });
        const user = store.changePassword(session.user.id, await hashPortalPassword(body.newPassword));
        revokeAzure(req, res); issueSession(req, res, user);
        res.json({ changed: true, returnTo: `${basePath}/dashboard/` });
      } catch (error) { next(error); }
      finally { activeHashes--; }
    });
    router.post('/api/portal/logout', csrf, (req, res) => {
      if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length) return res.status(400).json({ error: 'Provide an empty JSON object for sign-out.' });
      if (enabled) {
        sessions.delete(cookieId(req));
        cookie(req, res, '', 0);
        revokeAzure(req, res);
      }
      res.json({ signedOut: true, loginPath });
    });
  };
  const gate = (req, res, next) => {
    if (!enabled) return next();
    headers(res);
    const session = current(req);
    const publicPage = ['/login', '/login/', '/login/index.html'].includes(req.path);
    const publicAsset = /^\/assets\/[A-Za-z0-9._-]+\.(js|css)$/.test(req.path)
      || /^\/assets\/opencc-notices-[A-Za-z0-9_-]+\.txt$/.test(req.path);
    const providerPage = store?.edition === 'provider' && ['/', '/index.html', '/download', '/download/', '/download/index.html'].includes(req.path);
    if (publicPage || publicAsset || providerPage) return next();
    if (session) {
      req.portalUser = session.user;
      if (session.user?.mustChangePassword && !['/account/', '/account/index.html'].includes(req.path)) {
        if (/^\/api(?:\/|$)/i.test(req.path)) return res.set('X-Portal-Password-Change-Required', '1').status(403)
          .json({ error: 'Change your temporary password before using the portal.', code: 'password-change-required' });
        return res.redirect(303, `${basePath}/account/`);
      }
      return next();
    }
    const callback = /^\/api\/azure\/callback\/?$/i.test(req.path);
    const returnTo = callback ? `${basePath}/live/` : safePortalReturnTo(req.originalUrl, basePath);
    if (!callback && /^\/api(?:\/|$)/i.test(req.path)) {
      return res.set('X-Portal-Login-Required', '1').status(401).json({ error: 'Portal sign-in is required.', code: 'portal-login-required', loginPath });
    }
    res.redirect(303, `${loginPath}?${new URLSearchParams({ returnTo })}`);
  };
  const permit = (...required) => (req, res, next) => {
    if (!store) return next();
    const session = current(req);
    if (!session) return res.set('X-Portal-Login-Required', '1').status(401).json({ error: 'Portal sign-in is required.', code: 'portal-login-required', loginPath });
    if (session.user.mustChangePassword) return res.set('X-Portal-Password-Change-Required', '1').status(403).json({ error: 'Change your temporary password first.', code: 'password-change-required' });
    if (required.some(permission => !session.user.permissions.includes(permission))) return res.status(403).json({ error: 'Your role does not allow this module action.', code: 'permission-denied' });
    req.portalUser = session.user; next();
  };
  return { enabled, install, gate, permit, csrf, current };
}
