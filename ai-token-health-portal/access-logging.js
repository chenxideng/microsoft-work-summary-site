import { performance } from 'node:perf_hooks';
import { normalizeClientIp } from './access-geolocation.js';
import { administrationSections, dashboardSections } from './access-log-store.js';

export function accessClientSummary(userAgent) {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 512) : '';
  const bot = /bot|crawler|spider|slurp|headless|curl\/|wget\/|python-requests\/|^node$/i.test(ua);
  const platforms = [['Android', /Android/i], ['iOS', /iPhone|iPad|iPod/i], ['Windows', /Windows/i],
    ['macOS', /Macintosh|Mac OS X/i], ['Linux', /Linux/i]];
  const browsers = [['Edge', /Edg(?:A|iOS)?\/(\d{1,4})/], ['Firefox', /(?:Firefox|FxiOS)\/(\d{1,4})/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d{1,4})/], ['Safari', /Version\/(\d{1,4}).*Safari/]];
  const browser = browsers.map(([name, pattern]) => [name, pattern.exec(ua)]).find(([, match]) => match);
  return { browser: bot ? 'Bot / automation' : browser ? `${browser[0]} ${browser[1][1]}` : 'Unknown',
    operatingSystem: platforms.find(([, pattern]) => pattern.test(ua))?.[0] || 'Unknown',
    device: bot ? 'Bot / automation' : /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobile|iPhone|Android/i.test(ua) ? 'Mobile' : browser ? 'Desktop' : 'Unknown' };
}

export function accessPage(req, basePath) {
  if (basePath && !req.path.startsWith(`${basePath}/`) && req.path !== basePath) return null;
  let pathname = req.path.slice(basePath.length) || '/';
  if (/^\/(?:api|assets)(?:\/|$)/i.test(pathname) || /^\/healthz\/?$/.test(pathname)) return null;
  try { pathname = decodeURIComponent(pathname); } catch { pathname = '/other'; }
  const match = /^\/(?:(login|dashboard|live|admin|account|download)(?:\/index\.html)?\/?|index\.html)?$/.exec(pathname);
  const page = match ? match[1] || 'home' : null;
  if (!page && req.get('sec-fetch-dest') !== 'document' && !req.get('accept')?.includes('text/html')) return null;
  const section = page === 'admin' && administrationSections.includes(req.query.tab) ? req.query.tab
    : dashboardSections.includes(req.query.view) ? req.query.view : null;
  const workspaceSource = ['live', 'demo'].includes(req.query.source) ? req.query.source : page === 'live' ? 'live' : null;
  return { page: page || 'other', section, workspaceSource };
}

export function createAccessLogging({ store, geolocation, auth, basePath = '', logger = console, start = false,
  now = () => new Date(), monotonic = () => performance.now() }) {
  let stopped = false, writeErrors = 0, lastErrorAt = null;
  const failure = (error, operation) => {
    writeErrors++; lastErrorAt = now().toISOString();
    logger.error('Access logging failed', { operation, code: error.code || 'access-log-unavailable' });
  };
  const requestMetadata = req => ({ ip: normalizeClientIp(req.ip), ...accessClientSummary(req.get('user-agent')) });
  const record = (req, event, metadata = requestMetadata(req)) => {
    if (stopped) return false;
    try {
      store.append({ ...event, ...metadata, location: geolocation.lookup(metadata.ip) });
      return true;
    } catch (error) { failure(error, 'write'); return false; }
  };
  let timer;
  if (start) {
    void geolocation.load();
    timer = setInterval(() => {
      try { store.prune(); } catch (error) { failure(error, 'retention'); }
    }, 60000);
    timer.unref();
  }
  return {
    middleware(req, res, next) {
      if (basePath && !req.path.startsWith(`${basePath}/`) && req.path !== basePath) return next();
      const pathname = req.path.slice(basePath.length);
      const login = req.method === 'POST' && /^\/api\/portal\/login\/?$/.test(pathname);
      const page = ['GET', 'HEAD'].includes(req.method) ? accessPage(req, basePath) : null;
      if ((!login && !page) || stopped) return next();
      const started = monotonic(), session = login ? null : auth.current(req);
      const metadata = requestMetadata(req);
      const identity = session?.user ? { id: session.user.id, username: session.user.username } : null;
      let completed = false;
      const finish = aborted => {
        if (completed) return;
        completed = true;
        const actor = login ? req.accessLogIdentity : identity;
        record(req, { kind: login ? res.statusCode === 200 && !aborted ? 'login_success' : 'login_failure' : 'page_view',
          origin: 'http', username: actor?.username, userId: actor?.id,
          ...(page || { page: 'login', section: null, workspaceSource: null }),
          httpStatus: aborted ? 499 : res.statusCode, durationMs: Math.max(0, Math.round(monotonic() - started)) }, metadata);
      };
      res.once('finish', () => finish(false));
      res.once('close', () => finish(true));
      next();
    },
    navigation(req, values) {
      return record(req, { ...values, kind: 'page_view', origin: 'navigation',
        username: req.portalUser.username, userId: req.portalUser.id, httpStatus: null, durationMs: null });
    },
    status: () => ({ enabled: true, status: writeErrors ? 'degraded' : 'ok', database: store.health(),
      writeErrors, lastErrorAt, geolocation: geolocation.status() }),
    list: query => ({ ...store.list(query), health: { status: writeErrors ? 'degraded' : 'ok', writeErrors, lastErrorAt },
      geolocation: geolocation.status() }),
    refreshGeolocation: () => geolocation.load({ refresh: true }),
    stop() { if (!stopped) { stopped = true; clearInterval(timer); geolocation.stop(); store.close(); } },
  };
}
