const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fteMetrics } = require('./sync-synnex-2t-fte');
const { syncFteOnly } = require('./import-synnex-2t-statuses');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gcps-fte-test-'));
  const backupPath = path.join(directory, 'before.json');
  t.after(() => {
    fs.rmSync(backupPath, { force: true });
    fs.rmdirSync(directory);
  });
  const source = { partners: [{ mpnId: '123' }, { mpnId: '456' }] };
  const fte = fteMetrics({});
  fte.journey.enrollment = 0;
  fte.m1.gh300 = 2;
  const snapshot = {
    syncedAt: new Date(Date.now() - 10000).toISOString(),
    partnerStatusFilterApplied: false,
    partners: [
      { mpnId: '123', fteStatus: 'Matched', fte },
      { mpnId: '456', fteStatus: 'Not found in dashboard', fte: null }
    ]
  };
  const rows = ['123', '456'].map(mpnId => ({
    distributor: 'Synnex HK',
    mpn_id: mpnId,
    fte_json: '{"old":true}',
    fte_sync_status: 'Old status',
    fte_sync_error: 'Previous error',
    fte_synced_at: new Date(Date.now() - 86400000),
    spd_json: '{"dataAi":{"status":"Enrolled"}}',
    asp_json: '{"aiPlatform":{"status":"Enroled"}}',
    partner_name: `Partner ${mpnId}`,
    updated_by_email: 'previous-editor'
  }));
  rows.push({ ...structuredClone(rows[0]), distributor: 'TD-Synnex' });
  return { source, snapshot, rows, backupPath };
}

function connectionFor(rows, options = {}) {
  const state = { rows: structuredClone(rows), queries: [], commits: 0, rollbacks: 0, updates: 0 };
  let before;
  return {
    state,
    async beginTransaction() { before = structuredClone(state.rows); },
    async execute(sql, params) {
      state.queries.push(sql);
      if (sql.trim().startsWith('SELECT')) {
        const selected = state.rows.filter(row => row.distributor === params[0]).map(row => ({
          mpn_id: row.mpn_id,
          fte_json: row.fte_json,
          fte_sync_status: row.fte_sync_status,
          fte_sync_error: row.fte_sync_error,
          fte_synced_at: row.fte_synced_at
        }));
        if (options.corruptVerification && state.updates) selected[0].fte_sync_status = 'Incorrect';
        return [structuredClone(selected)];
      }
      assert.match(sql, /^\s*UPDATE disti_2t_partner_statuses SET fte_json/);
      assert.doesNotMatch(sql, /spd_json|asp_json|partner_name|territory|DELETE|INSERT/i);
      options.beforeUpdate?.();
      if (options.failUpdate && state.updates) throw new Error('Database update failed');
      const [fteJson, status, syncedAt, updater, distributor, mpnId] = params;
      const row = state.rows.find(row => row.distributor === distributor && row.mpn_id === mpnId);
      assert.ok(row);
      Object.assign(row, {
        fte_json: fteJson, fte_sync_status: status, fte_sync_error: '',
        fte_synced_at: new Date(syncedAt), updated_by_email: updater
      });
      state.updates++;
      return [{ affectedRows: 1 }];
    },
    async commit() { state.commits++; },
    async rollback() { state.rollbacks++; state.rows = structuredClone(before); }
  };
}

test('backs up before writing and synchronizes every FTE field without replacing other business data', async t => {
  const data = fixture(t);
  const connection = connectionFor(data.rows, { beforeUpdate: () => assert.ok(fs.existsSync(data.backupPath)) });
  const result = await syncFteOnly(connection, data.source, data.snapshot, data.backupPath);
  assert.equal(result.imported, 2);
  assert.equal(result.matched, 1);
  assert.equal(connection.state.commits, 1);
  assert.equal(connection.state.rollbacks, 0);
  const [matched, missing, otherDistributor] = connection.state.rows;
  assert.deepEqual(JSON.parse(matched.fte_json), data.snapshot.partners[0].fte);
  assert.equal(JSON.parse(matched.fte_json).journey.enrollment, 0);
  assert.equal(JSON.parse(matched.fte_json).journey.journeyCompleted, null);
  assert.equal(missing.fte_json, null);
  assert.equal(missing.fte_sync_status, 'Not found in dashboard');
  assert.equal(matched.fte_synced_at.getTime(), Math.floor(Date.parse(data.snapshot.syncedAt) / 1000) * 1000);
  for (const [index, row] of [matched, missing].entries()) {
    for (const field of ['spd_json', 'asp_json', 'partner_name']) assert.equal(row[field], data.rows[index][field]);
  }
  assert.deepEqual(otherDistributor, data.rows[2]);
  const backup = JSON.parse(fs.readFileSync(data.backupPath));
  assert.equal(backup.rows.length, 2);
  assert.equal(backup.rows[0].fte_json, data.rows[0].fte_json);
  assert.equal(backup.rows[0].spd_json, undefined);
  assert.ok(connection.state.queries.every(sql => !/DELETE|INSERT/i.test(sql)));
});

test('rejects duplicate, missing, or substituted source identities before updating', async t => {
  for (const change of [
    snapshot => { snapshot.partners.pop(); },
    snapshot => { snapshot.partners[1].mpnId = '123'; },
    snapshot => { snapshot.partners[1].mpnId = '789'; }
  ]) {
    const data = fixture(t);
    change(data.snapshot);
    const connection = connectionFor(data.rows);
    await assert.rejects(syncFteOnly(connection, data.source, data.snapshot, data.backupPath));
    assert.equal(connection.state.updates, 0);
    assert.equal(connection.state.commits, 0);
  }
});

test('rejects incomplete metrics, invented unmatched values, and invalid source metadata', async t => {
  for (const change of [
    snapshot => { delete snapshot.partners[0].fte.m1.gh300; },
    snapshot => { snapshot.partners[0].fte.m1.gh300 = '2'; },
    snapshot => { snapshot.partners[1].fte = {}; },
    snapshot => { snapshot.partners[0].fteStatus = 'Ambiguous'; },
    snapshot => { snapshot.partnerStatusFilterApplied = true; },
    snapshot => { snapshot.syncedAt = 'invalid'; },
    snapshot => { snapshot.syncedAt = new Date(Date.now() + 120000).toISOString(); }
  ]) {
    const data = fixture(t);
    change(data.snapshot);
    const connection = connectionFor(data.rows);
    await assert.rejects(syncFteOnly(connection, data.source, data.snapshot, data.backupPath));
    assert.equal(connection.state.updates, 0);
    assert.equal(connection.state.commits, 0);
  }
});

test('refuses partial website coverage and refuses to overwrite a newer FTE database version', async t => {
  for (const change of [
    rows => { rows.splice(1, 1); },
    rows => { rows[0].fte_synced_at = new Date(); }
  ]) {
    const data = fixture(t);
    change(data.rows);
    const connection = connectionFor(data.rows);
    await assert.rejects(syncFteOnly(connection, data.source, data.snapshot, data.backupPath));
    assert.equal(connection.state.updates, 0);
    assert.equal(connection.state.rollbacks, 1);
    assert.equal(fs.existsSync(data.backupPath), false);
  }
});

test('rolls back SQL and verification failures and retains the private pre-update backup', async t => {
  for (const options of [{ failUpdate: true }, { corruptVerification: true }]) {
    const data = fixture(t);
    const connection = connectionFor(data.rows, options);
    await assert.rejects(syncFteOnly(connection, data.source, data.snapshot, data.backupPath));
    assert.equal(connection.state.commits, 0);
    assert.equal(connection.state.rollbacks, 1);
    assert.deepEqual(connection.state.rows, data.rows);
    assert.ok(fs.existsSync(data.backupPath));
  }
});

test('never overwrites an existing rollback backup', async t => {
  const data = fixture(t);
  fs.writeFileSync(data.backupPath, 'retained backup');
  const connection = connectionFor(data.rows);
  await assert.rejects(syncFteOnly(connection, data.source, data.snapshot, data.backupPath), { code: 'EEXIST' });
  assert.equal(connection.state.updates, 0);
  assert.equal(fs.readFileSync(data.backupPath, 'utf8'), 'retained backup');
});

test('daily publication includes a hash-checked importer, private backups, and FTE-only database verification', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', 'sync-fte-reports.ps1'), 'utf8');
  assert.match(script, /\$UploadFiles = @\(\$ReportFiles\) \+ @\(\$ImportScript\)/);
  assert.match(script, /node --check '\$ImportScript'/);
  assert.match(script, /cp -p '\$PortalDirectory'.*previous/);
  assert.match(script, /node '\.\/\$ImportScript' --fte-only '\$remoteStage\/fte-before\.json'/);
  assert.match(script, /online checksums and reseller database FTE verified/);
  assert.doesNotMatch(script, /rmdir '\$remoteStage'/);
});
