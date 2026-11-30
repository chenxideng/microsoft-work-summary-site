import { BlockList, isIP } from 'node:net';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { Reader } from 'mmdb-lib';

const excluded = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
  ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) excluded.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 128], ['::1', 128], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) excluded.addSubnet(address, prefix, 'ipv6');

export function normalizeClientIp(value) {
  if (typeof value !== 'string' || value.length > 64 || !isIP(value)) return null;
  if (isIP(value) === 4) return value;
  const normalized = new URL(`http://[${value.split('%')[0]}]/`).hostname.slice(1, -1).toLowerCase();
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(normalized);
  if (!mapped) return normalized;
  const first = parseInt(mapped[1], 16), last = parseInt(mapped[2], 16);
  return `${first >> 8}.${first & 255}.${last >> 8}.${last & 255}`;
}

export function publicClientIp(value) {
  const ip = normalizeClientIp(value);
  return Boolean(ip && !excluded.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6'));
}

const safeName = value => typeof value === 'string' && value.length <= 128
  && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;

export function createAccessGeolocation({ filename = null, now = () => new Date(), logger = console,
  fetcher = fetch, readerFactory = bytes => new Reader(bytes) } = {}) {
  if (filename && (!path.isAbsolute(filename) || !/dbip-city-lite-\d{4}-(?:0[1-9]|1[0-2])\.mmdb$/.test(filename))) {
    throw new Error('The access-log geolocation database must be an absolute DB-IP City Lite MMDB path.');
  }
  let reader = null, state = 'not_loaded', month = null, loadedAt = null, lastError = null;
  let bytes = 0, sha256 = null, pending = null, controller = null, stopped = false;
  const status = () => ({ state: stopped ? 'stopped' : state, month, loadedAt, bytes, sha256,
    stale: Boolean(month && month !== now().toISOString().slice(0, 7)),
    source: 'DB-IP City Lite', sourceUrl: 'https://db-ip.com/', license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', lastError });
  const load = ({ refresh = false } = {}) => {
    if (pending) return pending;
    if (stopped) return Promise.resolve(status());
    state = 'loading'; lastError = null;
    pending = Promise.resolve().then(async () => {
      try {
        let contents, selectedMonth;
        const stat = filename && !refresh ? lstatSync(filename, { throwIfNoEntry: false }) : null;
        if (stat) {
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024 * 1024) throw new Error('Invalid local geolocation database.');
          contents = readFileSync(filename);
          selectedMonth = /dbip-city-lite-(\d{4}-\d{2})\.mmdb$/.exec(filename)[1];
        } else {
          selectedMonth = now().toISOString().slice(0, 7);
          controller = new AbortController();
          const response = await fetcher(`https://download.db-ip.com/free/dbip-city-lite-${selectedMonth}.mmdb.gz`, {
            redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
          });
          if (!response.ok || !response.body || Number(response.headers.get('content-length') || 0) > 128 * 1024 * 1024) {
            throw new Error('The public city database download was unavailable.');
          }
          const chunks = [];
          let size = 0;
          for await (const chunk of response.body) {
            size += chunk.length;
            if (size > 128 * 1024 * 1024) { controller.abort(); throw new Error('The city database download exceeded its limit.'); }
            chunks.push(chunk);
          }
          const compressed = Buffer.concat(chunks);
          contents = compressed[0] === 0x1f && compressed[1] === 0x8b
            ? gunzipSync(compressed, { maxOutputLength: 256 * 1024 * 1024 }) : compressed;
        }
        if (stopped) return status();
        const candidate = readerFactory(contents);
        if (!candidate.metadata?.databaseType?.toLowerCase().includes('city')) throw new Error('A city geolocation database is required.');
        reader = candidate; month = selectedMonth; bytes = contents.length;
        sha256 = createHash('sha256').update(contents).digest('hex');
        loadedAt = now().toISOString(); state = 'ready';
      } catch (error) {
        if (!stopped) {
          state = reader ? 'stale' : 'unavailable'; lastError = 'The local IP location database could not be loaded.';
          logger.error('Access geolocation database load failed', { code: error.code || 'geo-database-unavailable' });
        }
      }
      return status();
    }).finally(() => { pending = null; controller = null; });
    return pending;
  };
  return {
    load, status,
    lookup(value) {
      const ip = normalizeClientIp(value);
      if (!ip) return { status: 'unavailable', countryCode: null, region: null, city: null, databaseMonth: null };
      if (!publicClientIp(ip)) return { status: 'private_network', countryCode: null, region: null, city: null, databaseMonth: null };
      if (!reader) return { status: state === 'loading' ? 'pending' : 'unavailable', countryCode: null, region: null, city: null, databaseMonth: null };
      try {
        const record = reader.get(ip), countryCode = record?.country?.iso_code;
        if (typeof countryCode !== 'string' || !/^[A-Z]{2}$/.test(countryCode) || ['ZZ', 'XX'].includes(countryCode)) {
          return { status: 'unknown', countryCode: null, region: null, city: null, databaseMonth: month };
        }
        return { status: 'available', countryCode, region: safeName(record.subdivisions?.[0]?.names?.en),
          city: safeName(record.city?.names?.en), databaseMonth: month };
      } catch (error) {
        state = 'unavailable'; reader = null; lastError = 'The local IP location database could not be read.';
        logger.error('Access geolocation lookup failed', { code: error.code || 'geo-lookup-failed' });
        return { status: 'unavailable', countryCode: null, region: null, city: null, databaseMonth: month };
      }
    },
    stop() { stopped = true; controller?.abort(); reader = null; },
  };
}
