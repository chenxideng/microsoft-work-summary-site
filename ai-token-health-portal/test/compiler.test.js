import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBackend, APP_ROOT } from '../installer/build-backend.js';
import { buildRelease } from '../installer/build-release.js';
import { verifyFrontend } from '../installer/verify-frontend.js';

test('AST rewrite preserves each module filename/resource URL and does not trigger imported module CLI guards', async () => {
  const parent = path.join(APP_ROOT, 'out');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, 'compiler-fixture-'));
  try {
    await mkdir(path.join(root, 'nested'));
    await writeFile(path.join(root, 'a.js'), `import {fileURLToPath} from 'node:url'; import path from 'node:path';
export const a = import.meta.url;
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) throw new Error('Imported A main guard fired');`);
    await writeFile(path.join(root, 'nested', 'b.js'), `import {fileURLToPath} from 'node:url'; import path from 'node:path';
export const b = import.meta.url;
export const resource = new URL('./resource.sql', import.meta.url).href;
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) throw new Error('Imported B main guard fired');`);
    await writeFile(path.join(root, 'entry.js'), `export {a} from './a.js'; export {b,resource} from './nested/b.js'; export const literal = 'import.meta.url';`);
    const outfile = await buildBackend({ root, entry: 'entry.js' });
    const value = createRequire(import.meta.url)(outfile);
    assert.equal(value.a, pathToFileURL(path.join(root, 'a.js')).href);
    assert.equal(value.b, pathToFileURL(path.join(root, 'nested', 'b.js')).href);
    assert.equal(value.resource, pathToFileURL(path.join(root, 'nested', 'resource.sql')).href);
    assert.equal(value.literal, 'import.meta.url');
    assert.equal((await readFile(outfile, 'utf8')).includes('sourceMappingURL='), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Linux V8 cache/injection refuses a Windows/nonmatching runtime rather than producing a mislabeled executable', {
  skip: process.platform === 'linux' && process.arch === 'x64' && process.version === 'v22.23.4'
}, async () => {
  await assert.rejects(buildRelease({ frontend: 'verified-live' }), /Linux-x64 Node v22.23.4/);
});

test('all opaque frontend assets stay byte-identical to the authoritative live v1.5.2 source snapshot', async () => {
  const result = await verifyFrontend();
  assert.equal(result.sourceVersion, '1.5.2');
  assert.ok(result.filesVerified > 0);
  assert.match(result.sourceInventorySHA256, /^[a-f0-9]{64}$/);
});

test('runtime grants are manually guarded, client-ID SID based and restricted to the exact source table objects', async () => {
  const sql = await readFile(new URL('../deployment/runtime-grants.sql', import.meta.url), 'utf8');
  assert.match(sql, /CONVERT\(VARBINARY\(16\), @ClientId\)/);
  assert.match(sql, /TYPE = E/);
  assert.match(sql, /DB_NAME\(\) <> @ExpectedDatabase/);
  assert.doesNotMatch(sql, /GRANT\s+.+\s+ON\s+SCHEMA::|db_owner|db_datawriter|ALTER ROLE/i);
  const objects = [...sql.matchAll(/GRANT [^\n]+ON OBJECT::dbo\.(\w+)/g)].map(match => match[1]);
  assert.deepEqual(objects, ['alert_rules', 'alert_events', 'alert_observations', 'alert_evaluations']);
});

test('app, package and source CLI use the same release version', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const { APP_VERSION } = await import('../version.js');
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(packageJson.version, APP_VERSION);
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(lock.version, APP_VERSION);
});
