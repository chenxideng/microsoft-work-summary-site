import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { APP_ROOT } from '../installer/build-backend.js';
import { APP_VERSION } from '../version.js';
import { COMPANY_DEPLOYMENT_ASSETS } from '../deployment-assets.js';
import { reportingPolicy } from '../control-store.js';

const packageRoot = path.join(APP_ROOT, 'out', `v${APP_VERSION}`, 'package');
const executable = path.join(packageRoot, 'control-tower');
const skip = process.platform !== 'linux' || process.arch !== 'x64' || !existsSync(executable);

test('actual standalone executable is Linux-x64 ELF and reports aligned Node22/app version without node_modules', { skip }, async () => {
  const bytes = await readFile(executable);
  assert.deepEqual([...bytes.subarray(0, 4)], [0x7f, 0x45, 0x4c, 0x46]);
  assert.equal(bytes[4], 2);
  assert.equal(bytes.readUInt16LE(18), 62);
  const result = spawnSync(executable, ['--version'], { cwd: packageRoot, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(`v${APP_VERSION} (Node v22.23.4)`));
  const files = await readdir(packageRoot);
  for (const forbidden of ['node_modules', 'src', 'backend.cjs', 'package.json']) assert.ok(!files.includes(forbidden));
});

test('actual SEA provisioning CLI rejects invalid stdin with safe JSON/nonzero and no legacy CLI or web-server startup', { skip }, () => {
  const result = spawnSync(executable, ['--fabric-postprovision'], {
    cwd: packageRoot, input: '{}', encoding: 'utf8', timeout: 30000
  });

  test('actual SEA runtime check rejects deployment tokens without changing VM configuration or starting a server', { skip }, () => {
    const result = spawnSync(executable, ['--fabric-runtime-check'], {
      cwd: packageRoot, input: '{"sqlAccessToken":"synthetic-never-accepted"}',
      encoding: 'utf8', timeout: 30000
    });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr.trim()).error.code, 'INVALID_RUNTIME_CONTEXT');
    assert.doesNotMatch(result.stderr, /synthetic-never-accepted|listening/);
  });
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, '');
  assert.ok(JSON.parse(result.stderr.trim()).error.code);
  assert.doesNotMatch(result.stderr, /Use discover|Sign in to the target tenant|listening/);
});

test('actual SEA password CLI works via stdin without starting a web server', { skip }, () => {
  const result = spawnSync(executable, ['--hash-password'], {
    cwd: packageRoot, input: 'synthetic-sea-test-password\n', encoding: 'utf8', timeout: 30000
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout.trim(), /^scrypt\$16384\$8\$1\$/);
});

test('actual SEA documents the explicit configuration contract and ships its separate empty SQL schema', { skip }, async () => {
  const result = spawnSync(executable, ['--help'], { cwd: packageRoot, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /enableConfiguration/);
  assert.match(result.stdout, /18 object permissions/);
  assert.deepEqual(await readFile(path.join(packageRoot, 'fabric', 'business-configuration.sql')),
    await readFile(new URL('../fabric/business-configuration.sql', import.meta.url)));
  assert.deepEqual(await readFile(path.join(packageRoot, 'configuration.html')),
    await readFile(new URL('../configuration.html', import.meta.url)));
});

test('actual SEA normal startup resolves unchanged frontend/demo resources and preserves source health version/route behavior', { skip, timeout: 45000 }, async t => {
  const reserve = net.createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const child = spawn(executable, [], {
    cwd: packageRoot, env: { PATH: process.env.PATH, HOME: process.env.HOME,
      NODE_ENV: 'production', PORT: String(port), BASE_PATH: '/ai-finops' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await t.test('actual compiled provider delivers exact public workstation Fabric files alongside the five private company root files', { skip, timeout: 45000 }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aict-sea-company-zip-'));
    const filename = `ai-consumption-control-tower-v${APP_VERSION}-linux-x64.run`;
    const distribution = path.join(directory, filename);
    const fixture = Buffer.from('#!/usr/bin/env bash\n# synthetic distribution fixture; never install\nexit 0\n');
    await writeFile(distribution, fixture);
    const hashed = spawnSync(executable, ['--hash-password'], {
      input: 'synthetic-provider-only-password\n', encoding: 'utf8', timeout: 30000
    });
    assert.equal(hashed.status, 0, 'Synthetic provider verifier generation failed.');
    const reserve = net.createServer();
    await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
    const port = reserve.address().port;
    await new Promise(resolve => reserve.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(executable, [], {
      cwd: packageRoot, env: {
        PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'development',
        PORT: String(port), BASE_PATH: '/ai-finops', AZURE_PORTAL_ORIGIN: origin,
        PORTAL_LOGIN_REQUIRED: 'true', PORTAL_LOGIN_USERNAME: 'fixture-admin',
        PORTAL_LOGIN_PASSWORD_HASH: hashed.stdout.trim(),
        PORTAL_STATE_PATH: path.join(directory, 'fixture.sqlite'),
        CONTROL_EDITION: 'provider', CONTROL_RELEASE_PATH: distribution,
        CONTROL_RELEASE_SHA256: createHash('sha256').update(fixture).digest('hex')
      }, stdio: ['ignore', 'pipe', 'pipe']
    });
    let logs = '';
    child.stdout.on('data', bytes => { logs += bytes.toString(); });
    child.stderr.on('data', bytes => { logs += bytes.toString(); });
    try {
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null) throw new Error('Synthetic compiled provider exited before readiness.');
        try {
          ready = (await fetch(`${origin}/ai-finops/healthz`)).ok;
          if (ready) break;
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      assert.ok(ready, 'Synthetic compiled provider never became ready.');
      const application = await fetch(`${origin}/ai-finops/api/control/applications`, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Portal-Request': '1' },
        body: JSON.stringify({
          companyName: 'Synthetic SEA ZIP fixture', location: 'Fixture',
          useCase: 'Synthetic test only, no customer/business data', startAt: new Date().toISOString(),
          contactName: 'Fixture', contactEmail: 'fixture@example.invalid',
          telemetryConsent: false, policy: reportingPolicy
        })
      });
      assert.equal(application.status, 201, 'Synthetic compiled company application failed.');
      const receipt = await application.json();
      const response = await fetch(`${origin}/ai-finops/api/control/downloads/${receipt.applicationId}/package`,
        { headers: { 'X-Download-Key': receipt.downloadKey } });
      assert.equal(response.status, 200, 'Synthetic compiled company ZIP download failed.');
      const bytes = Buffer.from(await response.arrayBuffer());
      let end = bytes.length - 22;
      while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
      assert.ok(end >= 0);
      const entries = new Map(), count = bytes.readUInt16LE(end + 10);
      let cursor = bytes.readUInt32LE(end + 16);
      for (let index = 0; index < count; index++) {
        assert.equal(bytes.readUInt32LE(cursor), 0x02014b50);
        const method = bytes.readUInt16LE(cursor + 10), size = bytes.readUInt32LE(cursor + 20);
        const nameLength = bytes.readUInt16LE(cursor + 28), extra = bytes.readUInt16LE(cursor + 30);
        const comment = bytes.readUInt16LE(cursor + 32), offset = bytes.readUInt32LE(cursor + 42);
        const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
        const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
        const compressed = bytes.subarray(start, start + size);
        entries.set(name, method === 0 ? compressed : inflateRawSync(compressed));
        cursor += 46 + nameLength + extra + comment;
      }
      assert.deepEqual([...entries.keys()].sort(), [
        filename, 'install-guide.txt', 'company-bootstrap.json', 'superadmin-credentials.txt', 'activation-code.txt',
        ...COMPANY_DEPLOYMENT_ASSETS.map(item => item.name)
      ].sort());
      for (const asset of COMPANY_DEPLOYMENT_ASSETS) {
        assert.deepEqual(entries.get(asset.name), await readFile(path.join(packageRoot, asset.source)), asset.name);
      }
      assert.match(entries.get('install-guide.txt').toString('utf8'), /fabric-deployment\/README\.md/);
      assert.match(entries.get('install-guide.txt').toString('utf8'), /run Deploy-Fabric\.ps1 from that folder/);
    } finally {
      child.kill('SIGTERM');
      await Promise.race([new Promise(resolve => child.once('exit', resolve)),
        new Promise(resolve => setTimeout(resolve, 5000))]);
      if (child.exitCode === null) child.kill('SIGKILL');
      await rm(directory, { recursive: true, force: true });
    }
  });
  let logs = '';
  child.stdout.on('data', bytes => { logs += bytes.toString(); });
  child.stderr.on('data', bytes => { logs += bytes.toString(); });
  try {
    let health;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`Compiled server exited: ${logs}`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/ai-finops/healthz`);
        if (response.ok) { health = await response.json(); break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(health, logs);
    assert.equal(health.status, 'ok');
    assert.equal(health.version, APP_VERSION);
    assert.equal(health.businessConfiguration.configured, false);
    assert.equal(health.businessConfiguration.localFallback, false);
    const page = await fetch(`http://127.0.0.1:${port}/ai-finops/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /AI Consumption Control Tower/);
    const configuration = await fetch(`http://127.0.0.1:${port}/ai-finops/configuration/`);
    assert.equal(configuration.status, 200);
    assert.match(await configuration.text(), /Configuration document/);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([new Promise(resolve => child.once('exit', resolve)),
      new Promise(resolve => setTimeout(resolve, 5000))]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
