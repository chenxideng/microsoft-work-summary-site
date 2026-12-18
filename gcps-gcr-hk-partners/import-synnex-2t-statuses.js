const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { fteMetrics } = require('./sync-synnex-2t-fte');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const distributor = process.env.SYNNEX_2T_DISTRIBUTOR || 'Synnex HK';

function byMpn(partners) {
  return new Map(partners.map(partner => [String(partner.mpnId), partner]));
}

async function syncFteOnly(connection, source, snapshot, backupPath) {
  assert.ok(Array.isArray(source?.partners) && source.partners.length > 0, 'Missing tracked reseller list.');
  assert.ok(Array.isArray(snapshot?.partners), 'Missing FTE partner records.');
  assert.equal(snapshot.partnerStatusFilterApplied, false, 'FTE extraction must include every partner status.');
  const expectedIds = source.partners.map(partner => String(partner.mpnId));
  assert.ok(expectedIds.every(id => /^\d+$/.test(id)), 'Invalid tracked MPN ID.');
  assert.equal(new Set(expectedIds).size, expectedIds.length, 'Duplicate tracked MPN IDs.');
  assert.equal(snapshot.partners.length, expectedIds.length, 'Incomplete FTE partner coverage.');
  const updates = byMpn(snapshot.partners);
  assert.equal(updates.size, expectedIds.length, 'Duplicate FTE MPN IDs.');
  assert.ok(expectedIds.every(id => updates.has(id)), 'FTE snapshot does not match the tracked MPN IDs.');
  const timestamp = Date.parse(snapshot.syncedAt);
  assert.ok(Number.isFinite(timestamp) && timestamp <= Date.now() + 60000, 'Invalid FTE source timestamp.');
  const syncedAt = new Date(Math.floor(timestamp / 1000) * 1000);
  const metricShape = fteMetrics({});
  for (const partner of updates.values()) {
    assert.ok(['Matched', 'Not found in dashboard'].includes(partner.fteStatus), 'Invalid FTE source status.');
    if (partner.fteStatus !== 'Matched') {
      assert.equal(partner.fte, null, 'Unmatched FTE records must not contain metrics.');
      continue;
    }
    assert.ok(partner.fte && typeof partner.fte === 'object', 'Matched FTE metrics are missing.');
    assert.deepEqual(Object.keys(partner.fte).sort(), Object.keys(metricShape).sort(), 'Invalid FTE metric groups.');
    for (const [group, metrics] of Object.entries(metricShape)) {
      assert.ok(partner.fte[group] && typeof partner.fte[group] === 'object', `Missing FTE ${group} metrics.`);
      assert.deepEqual(Object.keys(partner.fte[group]).sort(), Object.keys(metrics).sort(), `Invalid FTE ${group} metrics.`);
      for (const value of Object.values(partner.fte[group])) {
        assert.ok(value === null || Number.isFinite(value), 'FTE metrics must retain numeric or null source values.');
      }
    }
  }
  const select = `SELECT mpn_id, fte_json, fte_sync_status, fte_sync_error, fte_synced_at
    FROM disti_2t_partner_statuses WHERE distributor = ? ORDER BY mpn_id FOR UPDATE`;
  await connection.beginTransaction();
  try {
    const [existing] = await connection.execute(select, [distributor]);
    const existingByMpn = new Map(existing.map(row => [String(row.mpn_id), row]));
    for (const id of expectedIds) {
      const row = existingByMpn.get(id);
      assert.ok(row, `Missing website status row for MPN ID ${id}; refusing a partial FTE update.`);
      assert.ok(!row.fte_synced_at || new Date(row.fte_synced_at).getTime() <= syncedAt.getTime(),
        `Website FTE data is newer than the candidate for MPN ID ${id}.`);
    }
    fs.writeFileSync(backupPath, JSON.stringify({
      distributor,
      backedUpAt: new Date().toISOString(),
      rows: existing.filter(row => updates.has(String(row.mpn_id)))
    }), { flag: 'wx', mode: 0o600 });
    for (const [id, partner] of updates) {
      await connection.execute(
        `UPDATE disti_2t_partner_statuses SET fte_json = ?, fte_sync_status = ?, fte_sync_error = '',
          fte_synced_at = ?, updated_by_email = ? WHERE distributor = ? AND mpn_id = ?`,
        [partner.fte ? JSON.stringify(partner.fte) : null, partner.fteStatus, syncedAt, 'fte-sync', distributor, id]
      );
    }
    const [verified] = await connection.execute(select, [distributor]);
    const verifiedByMpn = new Map(verified.map(row => [String(row.mpn_id), row]));
    for (const [id, partner] of updates) {
      const row = verifiedByMpn.get(id);
      assert.ok(row, `FTE verification lost MPN ID ${id}.`);
      assert.deepEqual(row.fte_json ? JSON.parse(row.fte_json) : null, partner.fte, `FTE metrics differ for ${id}.`);
      assert.equal(row.fte_sync_status, partner.fteStatus, `FTE status differs for ${id}.`);
      assert.equal(row.fte_sync_error, '', `FTE sync error remains for ${id}.`);
      assert.equal(new Date(row.fte_synced_at).getTime(), syncedAt.getTime(), `FTE timestamp differs for ${id}.`);
    }
    await connection.commit();
    return { distributor, imported: updates.size, matched: [...updates.values()].filter(row => row.fteStatus === 'Matched').length };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const fteOnly = args[0] === '--fte-only';
  if (args.length && (!fteOnly || args.length !== 2 || !args[1])) {
    throw new Error('Usage: node import-synnex-2t-statuses.js [--fte-only <private-backup-file>]');
  }
  const source = JSON.parse(fs.readFileSync(path.join(__dirname, 'synnex-2t-resellers.json'), 'utf8'));
  const fte = JSON.parse(fs.readFileSync(path.join(__dirname, 'synnex-2t-fte-snapshot.json'), 'utf8'));
  const prose = fteOnly ? null : JSON.parse(fs.readFileSync(path.join(__dirname, 'synnex-2t-prose-snapshot.json'), 'utf8'));
  const proseByMpn = prose ? byMpn(prose.partners) : null;
  const fteByMpn = byMpn(fte.partners);
  const partners = fteOnly ? [] : source.partners.map(partner => {
    const prosePartner = proseByMpn.get(partner.mpnId);
    const ftePartner = fteByMpn.get(partner.mpnId);
    if (!prosePartner || !ftePartner) throw new Error(`Missing synchronized data for MPN ID ${partner.mpnId}.`);
    return { partner, prosePartner, ftePartner };
  });

  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    connectionLimit: 2
  });
  const connection = await pool.getConnection();
  try {
    if (fteOnly) {
      console.log(JSON.stringify(await syncFteOnly(connection, source, fte, path.resolve(args[1]))));
      return;
    }
    await connection.beginTransaction();
    await connection.execute('DELETE FROM disti_2t_partner_statuses WHERE distributor = ?', [distributor]);
    for (const { partner, prosePartner, ftePartner } of partners) {
      await connection.execute(
        `INSERT INTO disti_2t_partner_statuses
          (distributor, mpn_id, partner_name, prose_company_name, prose_account_type, spd_json, asp_json, fte_json,
           asp_sync_status, asp_sync_error, fte_sync_status, fte_sync_error, prose_synced_at, fte_synced_at, updated_by_email)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          distributor,
          partner.mpnId,
          partner.partnerName,
          prosePartner.proseCompanyName || '',
          prosePartner.proseAccountType || '',
          JSON.stringify(prosePartner.spd || {}),
          JSON.stringify(prosePartner.asp || {}),
          ftePartner.fte ? JSON.stringify(ftePartner.fte) : null,
          prosePartner.syncStatus || '',
          prosePartner.syncError || '',
          ftePartner.fteStatus || '',
          '',
          new Date(prose.syncedAt),
          new Date(fte.syncedAt),
          'local-sync'
        ]
      );
    }
    await connection.commit();
    console.log(JSON.stringify({ distributor, imported: partners.length }));
  } catch (error) {
    if (!fteOnly) await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { syncFteOnly };
