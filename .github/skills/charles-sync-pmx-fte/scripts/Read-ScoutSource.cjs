'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createCdpClient } = require(path.resolve(__dirname,
  '..', '..', '..', '..', 'gcps-gcr-hk-partners', 'sync-synnex-2t-fte.js'));
const routes = require('../scout-program-routes.json');
const origin = 'https://api.partnerprograms.microsoft.com';
const api = '/en-us/dashboard/mpn/program/api';
const check = (condition, message) => { if (!condition) throw new Error(message); };

function selectPartner(rows, mpn) {
  check(Array.isArray(rows), 'Scout partner search did not return an array.');
  const matches = rows.filter(row => String(row.partnerNetworkId) === String(mpn) &&
    String(row.accountTypeName).toLowerCase() === 'partnerglobal');
  check(matches.length === 1 && typeof matches[0].accountId === 'string' &&
    matches[0].accountId.length > 0, 'Scout partner identity is missing or ambiguous.');
  return matches[0];
}

async function collectSource(portfolio, getJson, programRoutes = routes) {
  check(Array.isArray(portfolio) && portfolio.length > 0, 'A mapped partner portfolio is required.');
  const ids = portfolio.map(row => String(row.PartnerOneId));
  check(ids.every(id => /^\d+$/.test(id)) && new Set(ids).size === ids.length,
    'Partner IDs must be unique numeric identities.');
  const startedAt = new Date().toISOString();
  const partners = [];
  const accounts = new Set();
  const resources = new Map();
  for (const mpn of ids) {
    const partner = selectPartner(await getJson(`${api}/partnerSearch?q=${encodeURIComponent(mpn)}`), mpn);
    check(!accounts.has(partner.accountId), 'Different partner IDs resolved to the same Scout account.');
    accounts.add(partner.accountId);
    const account = encodeURIComponent(partner.accountId);
    const summary = await getJson(`${api}/manage/${account}/solutionspartner/summary`);
    const enrolment = await getJson(`/membership/program/api/v2/AdvancedSpecialization/enrolment?fields=benefitsinfo,metadatainfo&userId=${account}`);
    check(Array.isArray(summary?.data) && summary.data.length > 0 &&
      summary.data.some(row => row.solutionAreas && Object.keys(row.solutionAreas).length > 0),
    'Scout designation summary is empty or malformed.');
    check(Array.isArray(enrolment?.data) && enrolment.data.length > 0,
      'Scout specialization enrolment is empty or malformed.');
    const names = enrolment.data.map(row => row.programName);
    check(names.every(name => typeof name === 'string' && name.length > 0) &&
      new Set(names).size === names.length, 'Scout program identities are missing or duplicated.');
    const programs = {};
    for (const name of names) {
      const route = programRoutes[name];
      check(typeof route === 'string' && /^[a-z0-9-]+$/.test(route),
        `Scout ResourceData route is not reviewed for program ${name}. Update the public route map; do not omit it.`);
      const prequalifications = await getJson(`${api}/${encodeURIComponent(name)}/prequalifications?userId=${account}`);
      check(Array.isArray(prequalifications?.data) && prequalifications.data.length > 0,
        `Scout prequalification data is missing for ${name}.`);
      if (!resources.has(route)) {
        const resource = await getJson(`${api}/ResourceData/${route}`);
        check(resource?.data && Object.keys(resource.data).length > 0,
          `Scout requirements are missing for ${name}.`);
        resources.set(route, resource);
      }
      programs[name] = { prequalifications, resource: resources.get(route) };
    }
    partners.push({ mpn, partner, summary, enrolment, programs, retrievedAt: new Date().toISOString() });
  }
  return { schemaVersion: 1, startedAt, completedAt: new Date().toISOString(),
    source: origin, readOnly: true, complete: true, partners };
}

function cookieHeader(cookies, target) {
  const url = new URL(target);
  return cookies.filter(cookie => {
    const domain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    return domain && (url.hostname === domain || url.hostname.endsWith(`.${domain}`)) &&
      (!cookie.expires || cookie.expires < 0 || cookie.expires > Date.now() / 1000) &&
      (!cookie.secure || url.protocol === 'https:') &&
      (url.pathname === (cookie.path || '/') ||
        url.pathname.startsWith((cookie.path || '/').replace(/\/$/, '') + '/'));
  }).map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
}

function createReader(context, request = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  return async endpoint => {
    const url = new URL(endpoint, origin);
    check(url.origin === origin && (url.pathname.startsWith(api + '/') ||
      url.pathname.startsWith('/membership/program/api/v2/')),
    'Scout only allows the reviewed Partner Programs API origin and paths.');
    const headers = { accept: 'application/json', origin: 'https://partner.microsoft.com',
      referer: 'https://partner.microsoft.com/', 'user-agent': context.userAgent };
    const cookie = cookieHeader(context.cookies, url);
    if (cookie) headers.cookie = cookie;
    if (context.appToken) Object.assign(headers, {
      authorization: `Bearer ${context.appToken}`, 'x-appidaccesstoken': context.appToken,
      'x-requestsource': 'PROSE', 'x-source': 'partnercenterprogramsui', 'x-user': 'ProseUI'
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      let response;
      try {
        response = await request(url, { method: 'GET', headers, redirect: 'error',
          signal: AbortSignal.timeout(30000) });
      } catch (error) {
        if (!(error instanceof TypeError) && !['TimeoutError', 'AbortError'].includes(error.name)) throw error;
        if (attempt < 2) { await pause(500 * (attempt + 1)); continue; }
        throw new Error('Scout source connection failed after three bounded attempts.', { cause: error });
      }
      if (response.status === 429 || response.status >= 500) {
        if (attempt < 2) { await pause(500 * (attempt + 1)); continue; }
      }
      check(response.ok, `Scout API read failed (HTTP ${response.status}); restore normal authorization, not archived data.`);
      check((response.headers.get('content-type') || '').toLowerCase().includes('application/json'),
        'Scout returned a login page or non-JSON response.');
      return response.json();
    }
    throw new Error('Scout source retry limit exceeded.');
  };
}

async function readContext() {
  const response = await fetch('http://127.0.0.1:9333/json/list', { signal: AbortSignal.timeout(5000) });
  check(response.ok, 'The managed browser page list is unavailable.');
  const pages = await response.json();
  const candidates = pages.filter(page => {
    if (page.type !== 'page' || !URL.canParse(page.url)) return false;
    const url = new URL(page.url);
    return url.origin === 'https://partner.microsoft.com' &&
      (url.pathname.startsWith('/dashboard/v2/internal/tools/prose') ||
        url.pathname.startsWith('/dashboard/v2/internal/membership/solutionspartner') ||
        url.pathname.startsWith('/dashboard/v2/partnership/solutionspartner'));
  });
  check(candidates.length > 0, 'Open and sign in to the managed Partner Center / PrOSE tab first.');
  const page = candidates.find(target => target.url.includes('/tools/prose')) || candidates[0];
  const socketUrl = new URL(page.webSocketDebuggerUrl);
  check(socketUrl.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(socketUrl.hostname) &&
    socketUrl.port === '9333', 'Scout debugging must remain on local port 9333.');
  const cdp = createCdpClient(socketUrl.href);
  let timer;
  try {
    return await Promise.race([
      (async () => {
        const evaluated = await cdp.send('Runtime.evaluate', {
          expression: '({appToken: window.viewBag?.AppToken || "", userAgent: navigator.userAgent})',
          returnByValue: true
        });
        check(!evaluated.result?.exceptionDetails && evaluated.result?.result?.value,
          'The authenticated Scout page context is unavailable.');
        const cookies = await cdp.send('Network.getCookies', {
          urls: [origin + api + '/partnerSearch',
            origin + '/membership/program/api/v2/AdvancedSpecialization/enrolment', page.url]
        });
        return { ...evaluated.result.result.value, cookies: cookies.result?.cookies || [] };
      })(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Scout browser authentication probe timed out.')), 65000);
      })
    ]);
  } finally {
    clearTimeout(timer);
    cdp.close();
  }
}

async function main() {
  check(process.argv.length === 3, 'Usage: mapped-portfolio JSON on stdin | node Read-ScoutSource.cjs <new-private-directory>');
  const directory = path.resolve(process.argv[2]);
  const checkout = path.resolve(__dirname, '..', '..', '..', '..');
  const relative = path.relative(checkout, directory);
  check(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative),
    'Keep private Scout source evidence outside the checkout.');
  check(!fs.existsSync(directory), 'Use a new private output directory; existing evidence is never overwritten.');
  const portfolio = JSON.parse(fs.readFileSync(0, 'utf8'));
  const context = await readContext();
  try {
    const evidence = await collectSource(portfolio, createReader(context));
    fs.mkdirSync(path.dirname(directory), { recursive: true, mode: 0o700 });
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.writeFileSync(path.join(directory, '_raw_fetch.json'), JSON.stringify(evidence, null, 2),
      { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ outDir: directory, count: evidence.partners.length,
      startedAt: evidence.startedAt, completedAt: evidence.completedAt, readOnly: true,
      reportsGenerated: false, publicationVerified: false }));
  } finally {
    context.appToken = '';
    context.cookies = [];
  }
}

if (require.main === module) main().catch(error => {
  console.error(error.message || 'Scout source connection failed.');
  process.exitCode = 1;
});
module.exports = { collectSource, selectPartner, cookieHeader, createReader };
