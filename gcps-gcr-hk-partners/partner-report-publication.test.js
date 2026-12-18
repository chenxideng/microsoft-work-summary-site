const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const scripts = path.join(__dirname, '..', '.github', 'skills', 'charles-sync-pmx-fte', 'scripts');
const publisher = path.join(scripts, 'Publish-PartnerReports.ps1');
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const { verifyReportPublication } = require(path.join(scripts, 'verify-live-data.cjs'));
const html = (id, name, content) =>
  `<!doctype html><html><body>Partner One ID: ${id} | Partner: ${name}<p>${content}</p></body></html>`;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'partner-publication-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const portal = path.join(root, 'gcps-gcr-hk-partners', 'spdasp-reports');
  const canonical = path.join(root, 'canonical');
  for (const directory of [source, portal, canonical]) fs.mkdirSync(directory, { recursive: true });
  const reports = Array.from({ length: 10 }, (_, index) => {
    const id = String(9000000 + index);
    const name = `Fixture Partner ${index}`;
    const file = `fixture-${index}.html`;
    const previous = html(id, name, 'Retain the original date and content');
    fs.writeFileSync(path.join(source, file), html(id, name, 'Fresh candidate'));
    fs.writeFileSync(path.join(portal, file), previous);
    fs.writeFileSync(path.join(canonical, file), previous);
    return { file, partnerOneId: id, legalName: name, sha256: hash(previous), preserve: index === 0 };
  });
  const mapping = reports.map(row =>
    `${quote(row.file)} = @{ Target=${quote(row.file)}; PartnerOneId=${quote(row.partnerOneId)}; LegalName=${quote(row.legalName)} }`
  ).join('\n');
  fs.writeFileSync(path.join(root, 'sync-spdasp-reports.ps1'),
    `param([string]$SourceDirectory=${quote(canonical)})\n$ReportMap=@{\n${mapping}\n}\n`);
  return { root, source, portal, reports };
}

function inputs(f, ids = [], canonical) {
  const preserve = ids.map(quote).join(',');
  const command = `. ${quote(publisher)} -SourceDirectory ${quote(f.source)} -RepositoryRoot ${quote(f.root)}` +
    (canonical ? ` -CanonicalDirectory ${quote(canonical)}` : '') + '; ' +
    `Get-ReportInputs -Root ${quote(f.root)} -Source ${quote(f.source)} -PreserveIds @(${preserve}) | ConvertTo-Json -Depth 6`;
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  return result;
}

test('default publication still validates and selects all ten fresh source files', t => {
  const f = fixture(t);
  const result = inputs(f);
  assert.equal(result.status, 0, result.stderr);
  const rows = JSON.parse(result.stdout).Rows;
  assert.equal(rows.length, 10);
  assert.ok(rows.every(row => !row.preserve && path.dirname(row.SourcePath) === f.source));
});

test('a new computer can override only its canonical path without changing report identities', t => {
  const f = fixture(t);
  const canonical = path.join(f.root, 'new-computer-reports');
  fs.mkdirSync(canonical);
  const result = inputs(f, [], canonical);
  assert.equal(result.status, 0, result.stderr);
  const configuration = JSON.parse(result.stdout);
  const actual = fs.statSync(configuration.Canonical);
  const expected = fs.statSync(canonical);
  assert.deepEqual([actual.dev, actual.ino], [expected.dev, expected.ino]);
  assert.deepEqual(configuration.Rows.map(row => row.partnerOneId).sort(),
    f.reports.map(row => row.partnerOneId).sort());
});

test('an explicitly retained partner selects the existing report even when its fresh source is blank', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.source, f.reports[0].file), '');
  const result = inputs(f, [f.reports[0].partnerOneId]);
  assert.equal(result.status, 0, result.stderr);
  const rows = JSON.parse(result.stdout).Rows;
  const retained = rows.find(row => row.preserve);
  assert.equal(retained.SourcePath, path.join(f.portal, f.reports[0].file));
  assert.equal(retained.sha256, f.reports[0].sha256);
  assert.equal(rows.filter(row => !row.preserve).length, 9);
  const withoutExplicitRetention = inputs(f);
  assert.notEqual(withoutExplicitRetention.status, 0);
  assert.match(withoutExplicitRetention.stderr, /identity does not match/);
});

test('unknown or duplicate retained identities cannot silently exclude a partner', t => {
  const f = fixture(t);
  for (const ids of [['9999999'], [f.reports[0].partnerOneId, f.reports[0].partnerOneId]]) {
    const result = inputs(f, ids);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Preserved partner IDs must be unique identities/);
  }
});

test('the production checker rejects a concurrently changed retained report', t => {
  const f = fixture(t);
  const manifest = path.join(f.root, 'manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({ spdAspReports: f.reports }));
  const shell = fs.readFileSync(path.join(scripts, 'publish-partner-reports.sh'), 'utf8');
  const checker = shell.match(/<<'NODE'\r?\n([\s\S]*?)\r?\nNODE/)[1];
  const verify = () => spawnSync(process.execPath, ['-', f.portal, manifest, 'preserved'],
    { input: checker, encoding: 'utf8', timeout: 10000 });
  const unchanged = verify();
  assert.equal(unchanged.status, 0, unchanged.stderr);
  fs.appendFileSync(path.join(f.portal, f.reports[0].file), '<p>Concurrent update</p>');
  const changed = verify();
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /AssertionError/);
});

test('combined data verification accepts an explicitly retained report only at its original hash and timestamp', () => {
  const bytes = Buffer.from('retained partner report');
  const report = { sha256: hash(bytes), preserve: true,
    previousSha256: hash(bytes), previousMtimeMs: 1000 };
  assert.doesNotThrow(() => verifyReportPublication(report, bytes, 1000, 2000));
  assert.throws(() => verifyReportPublication(report, bytes, 1001, 2000),
    /retained partner report timestamp changed/);
  assert.throws(() => verifyReportPublication({ ...report, previousSha256: hash('other report') },
    bytes, 1000, 2000), /differs from its pre-sync baseline/);
  assert.throws(() => verifyReportPublication({ ...report, previousMtimeMs: undefined },
    bytes, 1000, 2000), /trusted baseline timestamp/);
});

test('combined verification does not treat an unmarked old report as a fresh publication', () => {
  const bytes = Buffer.from('partner report');
  assert.throws(() => verifyReportPublication({ sha256: hash(bytes) }, bytes, 1000, 2000),
    /not published in this run/);
  assert.doesNotThrow(() => verifyReportPublication({ sha256: hash(bytes) }, bytes, 2001, 2000));
  assert.throws(() => verifyReportPublication({ sha256: hash(bytes), preserve: 'true' },
    bytes, 1000, 2000), /explicit boolean/);
});
