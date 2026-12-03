import { build } from 'esbuild';
import postject from 'postject';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROOT, BUILD_ROOT, buildBackend } from './build-backend.js';
import { verifyFrontend } from './verify-frontend.js';
import { appendWrapper } from './wrapper.js';
import { APP_VERSION } from '../version.js';

export async function fileSHA256(filename) {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(filename)) digest.update(bytes);
  return digest.digest('hex');
}

function run(program, args, cwd = APP_ROOT, stdout = 'inherit') {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, stdio: ['ignore', stdout, 'inherit'] });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`Build command failed (${code ?? signal}).`)));
  });
}

async function filesIn(root, relative = '') {
  const result = [];
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error('Release symlinks are not permitted.');
    if (entry.isDirectory()) result.push(...await filesIn(root, name));
    else result.push(name);
  }
  return result.sort();
}

async function copyResource(packageRoot, name) {
  const target = path.join(packageRoot, name);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(path.join(APP_ROOT, name), target);
  await chmod(target, name === 'control-tower' ? 0o750 : 0o644);
}

async function dependencyNotices() {
  const sections = [];
  async function packages(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const directory = path.join(folder, entry.name);
      if (entry.name.startsWith('@')) { await packages(directory); continue; }
      const entries = await readdir(directory, { withFileTypes: true });
      for (const item of entries) {
        if (item.isFile() && /^(?:licen[cs]e|copying|copyright|notice)(?:[._-].*)?$/i.test(item.name)) {
          sections.push(`\n${path.relative(APP_ROOT, directory)}/${item.name}\n${await readFile(path.join(directory, item.name), 'utf8')}`);
        }
      }
      if (entries.some(item => item.isDirectory() && item.name === 'node_modules')) {
        await packages(path.join(directory, 'node_modules'));
      }
    }
  }
  await packages(path.join(APP_ROOT, 'node_modules'));
  return sections.sort().join('\n');
}

async function canonicalDirectories(folder) {
  await chmod(folder, 0o755);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) await canonicalDirectories(path.join(folder, entry.name));
  }
}

export async function buildRelease({ frontend, preparedBackend = false } = {}) {
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.version !== 'v22.23.4') {
    throw new Error('Release compilation/injection requires isolated Linux-x64 Node v22.23.4.');
  }
  if (frontend !== 'verified-live') {
    throw new Error('Original frontend feature source is incomplete. Explicit --frontend=verified-live is required to preserve unchanged verified v1.5.2 assets; no reconstructed frontend is accepted.');
  }
  const packageJson = JSON.parse(await readFile(path.join(APP_ROOT, 'package.json'), 'utf8'));
  if (packageJson.version !== APP_VERSION) throw new Error('App/package/installer version mismatch.');
  const frontendProvenance = await verifyFrontend();
  await mkdir(BUILD_ROOT, { recursive: true });
  const backend = path.join(BUILD_ROOT, 'backend.cjs');
  if (!preparedBackend) await buildBackend();
  await run(process.execPath, ['--random-seed=42', '--no-lazy', '--no-flush-bytecode',
    path.join(APP_ROOT, 'installer', 'compile-bytecode.cjs'), backend, path.join(BUILD_ROOT, 'app.jsc')]);
  await build({
    entryPoints: [path.join(APP_ROOT, 'installer', 'sea-bootstrap.cjs')],
    outfile: path.join(BUILD_ROOT, 'sea-bootstrap.cjs'),
    bundle: true, platform: 'node', format: 'cjs', target: 'node22',
    sourcemap: false, legalComments: 'inline',
    // bytenode's optional Electron compiler is not used by this Node-only
    // runtime loader. Do not install or bundle an unrelated Electron runtime.
    external: ['electron']
  });
  await writeFile(path.join(BUILD_ROOT, 'sea-config.json'), JSON.stringify({
    main: 'sea-bootstrap.cjs', output: 'sea-prep.blob',
    disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false,
    assets: { 'app.bytecode': 'app.jsc' }
  }));
  await run(process.execPath, ['--experimental-sea-config', 'sea-config.json'], BUILD_ROOT);
  const outputRoot = path.join(APP_ROOT, 'out', `v${APP_VERSION}`);
  const packageRoot = path.join(outputRoot, 'package');
  await rm(packageRoot, { recursive: true, force: true });
  await mkdir(packageRoot, { recursive: true });
  const executable = path.join(packageRoot, 'control-tower');
  await copyFile(process.execPath, executable);
  await chmod(executable, 0o750);
  await postject.inject(executable, 'NODE_SEA_BLOB', await readFile(path.join(BUILD_ROOT, 'sea-prep.blob')), {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
  });
  const source = JSON.parse(await readFile(path.join(APP_ROOT, '..', 'source-provenance.json'), 'utf8'));
  for (const [name, item] of Object.entries(source.files)) {
    if (['live-opaque-frontend-asset', 'live-public-proposal', 'demo-resource', 'live-nonsecret-fabric-resource'].includes(item.kind)) {
      await copyResource(packageRoot, name);
    }
  }
  await copyResource(packageRoot, 'installer/install-vm.sh');
  await copyResource(packageRoot, 'configuration.html');
  await copyResource(packageRoot, 'fabric/business-configuration.sql');
  await copyFile(path.join(packageRoot, 'installer', 'install-vm.sh'), path.join(packageRoot, 'install-vm.sh'));
  await rm(path.join(packageRoot, 'installer'), { recursive: true });
  for (const name of await filesIn(path.join(APP_ROOT, 'deployment'))) {
    if (/(?:^|\/)(?:\.state|\.terraform|\.azure|private)(?:\/|$)/.test(name)
      || /\.(?:tfstate|tfplan|key|pem|pfx|p12|zip|run)(?:\.|$)/i.test(name)
      || !(name.endsWith('.tf') || name.endsWith('.hcl') || name.endsWith('.ps1')
        || name.endsWith('.md') || name.endsWith('.sql') || name.endsWith('.json')
        || name === 'fabric/Connect-FabricRuntime.sh' || name === 'fabric/.gitignore')) {
      throw new Error('Unapproved deployment resource in candidate.');
    }
    const text = await readFile(path.join(APP_ROOT, 'deployment', name), 'utf8');
    if (/-----BEGIN (?:[A-Z ]+)?PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\./.test(text)) {
      throw new Error('Credential material is not permitted in deployment resources.');
    }
    await copyResource(packageRoot, `deployment/${name}`);
  }
  const nodeLicense = await readFile(path.resolve(path.dirname(process.execPath), '..', 'LICENSE'), 'utf8');
  await writeFile(path.join(packageRoot, 'THIRD_PARTY_NOTICES.txt'),
    `Node.js\n${nodeLicense}\n${await dependencyNotices()}\nRetained OpenCC notices are also in dist/assets.\n`);
  const content = await filesIn(packageRoot);
  await writeFile(path.join(packageRoot, 'release.json'), JSON.stringify({
    product: packageJson.description, version: APP_VERSION, node: process.version,
    v8: process.versions.v8, platform: 'linux-x64', sourceCommit: null,
    sourceIncluded: false, sourceMaps: false, backend: 'V8 bytecode embedded in Node.js SEA',
    sourceProvenance: { kind: source.sourceKind, release: source.sourceRelease,
      version: source.sourceVersion, inventorySHA256: source.sourceInventorySHA256 },
    frontend: { mode: 'unchanged-verified-live-assets', ...frontendProvenance,
      sourceBuildValidated: false },
    packageLockSHA256: await fileSHA256(path.join(APP_ROOT, 'package-lock.json')),
    nodeBinarySHA256: await fileSHA256(process.execPath),
    backendBytecodeSHA256: await fileSHA256(path.join(BUILD_ROOT, 'app.jsc')),
    resourceChanges: { 'fabric/consumption-analysis.py': {
      baselineSHA256: source.files['fabric/consumption-analysis.py'].sha256,
      currentSHA256: await fileSHA256(path.join(APP_ROOT, 'fabric', 'consumption-analysis.py')),
      reason: 'Approved bounded all-replica readiness preflight before history writes; archive/math/ownership unchanged'
    } },
    deploymentValidation: { compiledScriptInvocation: 'not-established-by-build', runtimeIdentity: 'not-established-by-build' },
    files: content
  }, null, 2) + '\n');
  const checksums = [];
  for (const name of await filesIn(packageRoot)) {
    await chmod(path.join(packageRoot, name), name === 'control-tower' ? 0o750 : 0o644);
    checksums.push(`${await fileSHA256(path.join(packageRoot, name))}  ${name}`);
  }
  await writeFile(path.join(packageRoot, 'SHA256SUMS'), checksums.join('\n') + '\n');
  await chmod(path.join(packageRoot, 'SHA256SUMS'), 0o644);
  await canonicalDirectories(packageRoot);
  const tar = path.join(outputRoot, 'payload.tar');
  const gzip = path.join(outputRoot, 'payload.tar.gz');
  await run('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0',
    '--numeric-owner', '--format=ustar', '-cf', tar, '-C', packageRoot, '.']);
  const stream = await open(gzip, 'w');
  try { await run('gzip', ['-n', '-9', '-c', tar], APP_ROOT, stream.fd); }
  finally { await stream.close(); }
  const payloadSHA256 = await fileSHA256(gzip);
  const installer = path.join(outputRoot, `ai-consumption-control-tower-v${APP_VERSION}-linux-x64.run`);
  await appendWrapper(installer, gzip, APP_VERSION, payloadSHA256);
  const result = { version: APP_VERSION, executable, installer,
    installerSHA256: await fileSHA256(installer), payloadSHA256,
    sourceInventorySHA256: source.sourceInventorySHA256 };
  await writeFile(path.join(outputRoot, 'build-result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  buildRelease({ frontend: args.includes('--frontend=verified-live') ? 'verified-live' : null,
    preparedBackend: args.includes('--prepared-backend') }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
