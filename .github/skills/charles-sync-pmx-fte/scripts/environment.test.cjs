const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const setup = path.join(__dirname, 'Initialize-SyncEnvironment.ps1');
const manifest = require('../connectors.json');
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const root = path.resolve(__dirname, '..', '..', '..', '..');

function powershell(command) {
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  return result;
}

test('default onboarding fails explicitly on an incomplete clone without creating state or launching setup', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-environment-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const state = path.join(directory, 'private', 'environment.json');
  const result = powershell(`& ${quote(setup)} -RepositoryRoot ${quote(directory)} -StatePath ${quote(state)}`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Incomplete checkout; missing connector files/);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('all declared readers load from the clean repository without private inputs or source calls', () => {
  for (const file of manifest.requiredRepositoryFiles) {
    assert.ok(fs.existsSync(path.join(root, file)), `Missing packaged runtime: ${file}`);
  }
  for (const file of ['refresh-pmx-projects.js', 'sync-portal-fte.js', 'sync-synnex-2t-fte.js']) {
    assert.doesNotThrow(() => require(path.join(root, 'gcps-gcr-hk-partners', file)));
  }
  assert.doesNotThrow(() => require('./Read-ScoutSource.cjs'));
});

test('requires each private baseline input instead of accepting a partial recovery', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-inputs-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(directory, 'gcps-gcr-hk-partners'));
  fs.writeFileSync(path.join(directory, 'gcps-gcr-hk-partners', manifest.privateInputs[0]), '{"fixture":true}');
  const command = `. ${quote(setup)}; $m = Get-Content ${quote(path.join(__dirname, '..', 'connectors.json'))} -Raw | ConvertFrom-Json; ` +
    `$missing = @(Get-MissingSyncInputs -Root ${quote(directory)} -Manifest $m); ` +
    `$missing | ConvertTo-Json`;
  const result = powershell(command);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), manifest.privateInputs.slice(1));
});

test('task selection excludes report replay until its canonical input is explicitly configured', () => {
  const command = `. ${quote(setup)}; $m = Get-Content ${quote(path.join(__dirname, '..', 'connectors.json'))} -Raw | ConvertFrom-Json; ` +
    `@{ withoutReports = @(Get-SyncTaskDefinitions -Manifest $m | Select-Object -ExpandProperty action); ` +
    `withReports = @(Get-SyncTaskDefinitions -Manifest $m -CanonicalReports 'C:\\private\\reports' | Select-Object -ExpandProperty action) } | ConvertTo-Json`;
  const result = powershell(command);
  assert.equal(result.status, 0, result.stderr);
  const tasks = JSON.parse(result.stdout);
  assert.deepEqual(tasks.withoutReports, ['Fte', 'Pmx']);
  assert.deepEqual(tasks.withReports, ['Fte', 'Pmx', 'Reports']);
});

test('new connector entrypoints contain no policy bypass, password arguments, or automatic task execution', () => {
  const transport = fs.readFileSync(path.join(__dirname, 'Invoke-DeploymentTransport.ps1'), 'utf8');
  const publisher = fs.readFileSync(path.join(__dirname, 'Publish-PartnerReports.ps1'), 'utf8');
  const onboarding = fs.readFileSync(setup, 'utf8');
  assert.doesNotMatch(transport + publisher, /['"]-pw['"]|-pw\s+\$/);
  assert.match(transport, /CurrentUserOnly/);
  assert.match(transport, /'-pwfile'/);
  assert.doesNotMatch(onboarding, /ExecutionPolicy|Start-ScheduledTask|account set/);
  assert.match(onboarding, /--remote-debugging-address=127\.0\.0\.1/);
  assert.match(onboarding, /-LogonType Interactive -RunLevel Limited/);
});
