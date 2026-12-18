#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
if [ -z "${BASH_VERSION:-}" ]; then exec /bin/bash "$0" "$@"; fi
set -Eeuo pipefail
umask 077
stage='__STAGE__'
app=/var/www/gcps-gcr-hk-partners
service=gcps-gcr-hk-partners.service
cd "$app"
exec 9>/var/lock/gcps-pmx-daily-sync.lock
flock -n 9
for ((index=0; index<__CHUNKS__; index++)); do
  printf -v chunk '%s/chunk-%04d' "$stage" "$index"
  cat "$chunk"
done | base64 -d > "$stage/snapshot.br"
printf '%s\n' '__COMPRESSED_HASH__  '"$stage/snapshot.br" | sha256sum -c -
node - "$stage" <<'NODE'
const fs = require('fs');
const zlib = require('zlib');
const assert = require('node:assert/strict');
const stage = process.argv[2];
const bytes = zlib.brotliDecompressSync(fs.readFileSync(`${stage}/snapshot.br`));
const snapshot = JSON.parse(bytes);
assert.equal(snapshot.readOnly, true);
assert.equal(snapshot.coverage?.complete, true);
assert.ok(Array.isArray(snapshot.projects));
assert.equal(new Set(snapshot.projects.map(project => project.id)).size, snapshot.projects.length);
const age = Date.now() - Date.parse(snapshot.generatedAt);
assert.ok(age >= -60000 && age < 45 * 60000, 'Snapshot must be fresh');
fs.writeFileSync(`${stage}/pmx-projects.json`, bytes, {flag:'wx'});
NODE
printf '%s\n' '__SNAPSHOT_HASH__  '"$stage/pmx-projects.json" | sha256sum -c -
cp -p pmx-projects.json "$stage/previous.json"
cat > "$stage/database.cjs" <<'NODE'
const fs = require('fs');
const path = require('path');
const Module = require('module');
const assert = require('node:assert/strict');
const stage = process.argv[2];
const mode = process.argv[3];
const app = process.cwd();
const { isFy27ProjectName } = require(path.join(app, 'pmx-pioneer-project-names'));
const runtimePath = path.join(app, 'server.js');
const source = fs.readFileSync(runtimePath, 'utf8');
const start = source.lastIndexOf('\ninitializeDatabase()');
assert.ok(start > 0, 'Unknown server startup layout');
const runtime = new Module(runtimePath);
runtime.filename = runtimePath;
runtime.paths = Module._nodeModulePaths(app);
runtime._compile(source.slice(0, start) + '\nmodule.exports={pool,syncFy27PmxProjects,getStoredPioneerInnovationRows};', runtimePath);
const {pool,syncFy27PmxProjects,getStoredPioneerInnovationRows} = runtime.exports;
(async () => {
  try {
    if (mode === 'backup') {
      const [rows] = await pool.query('SELECT * FROM pioneer_innovation_projects ORDER BY id');
      fs.writeFileSync(`${stage}/pioneer-before.json`, JSON.stringify(rows), {flag:'wx',mode:0o600});
    } else if (mode === 'restore') {
      const rows = JSON.parse(fs.readFileSync(`${stage}/pioneer-before.json`));
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.query('DELETE FROM pioneer_innovation_projects');
        for (const row of rows) {
          await connection.execute(
            'INSERT INTO pioneer_innovation_projects (id,fields_json,created_by_email,updated_by_email,created_at,updated_at) VALUES (?,?,?,?,?,?)',
            [row.id,row.fields_json,row.created_by_email,row.updated_by_email,new Date(row.created_at),new Date(row.updated_at)]
          );
        }
        await connection.commit();
      } catch (error) { await connection.rollback(); throw error; }
      finally { connection.release(); }
    } else if (mode === 'sync') {
      const rows = await syncFy27PmxProjects();
      const snapshot = JSON.parse(fs.readFileSync('pmx-projects.json'));
      const projects = snapshot.projects.filter(project =>
        isFy27ProjectName(project.name) && project.projectType.toLowerCase().startsWith('pioneer innovation'));
      for (const project of projects) {
        const matches = rows.filter(row => row.pmxProjectId === project.id && row.source === 'pmx');
        assert.equal(matches.length, 1, `Expected one website row for ${project.id}`);
        assert.equal(matches[0].active, true);
        assert.equal(matches[0].projectStatus, project.status);
        assert.equal(matches[0].partnerOneName, project.partner);
      }
      assert.equal(rows.filter(row => row.source === 'pmx').length, projects.length);
      await syncFy27PmxProjects();
      assert.deepEqual(await getStoredPioneerInnovationRows(), rows, 'Sync must be idempotent');
      console.log(`Verified ${projects.length} Pioneer projects against the candidate.`);
    } else {
      throw new Error(`Unknown database operation: ${mode}`);
    }
  } finally { await pool.end(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
NODE
stopped=0
backed_up=0
activated=0
rollback() {
  result=$?
  trap - ERR
  set +e
  if [ "$stopped" = 1 ]; then
    systemctl stop "$service"
    if [ "$activated" = 1 ]; then
      cp -p "$stage/previous.json" "$app/pmx-projects.json.rollback"
      mv -f "$app/pmx-projects.json.rollback" "$app/pmx-projects.json"
    fi
    if [ "$backed_up" = 1 ]; then
      node "$stage/database.cjs" "$stage" restore || printf '\nPMX_DATABASE_ROLLBACK_FAILED\n' >&2
    fi
    systemctl start "$service" || printf '\nPMX_SERVICE_RECOVERY_FAILED\n' >&2
  fi
  printf '\nPMX_DAILY_PUBLICATION_FAILED\n' >&2
  exit "$result"
}
trap rollback ERR
systemctl is-active --quiet "$service"
stopped=1
systemctl stop "$service"
node "$stage/database.cjs" "$stage" backup
backed_up=1
cp "$stage/pmx-projects.json" "$app/pmx-projects.json.next"
chown --reference="$app/pmx-projects.json" "$app/pmx-projects.json.next"
chmod --reference="$app/pmx-projects.json" "$app/pmx-projects.json.next"
activated=1
mv -f "$app/pmx-projects.json.next" "$app/pmx-projects.json"
node "$stage/database.cjs" "$stage" sync
systemctl start "$service"
for attempt in {1..30}; do
  if curl --silent --fail http://127.0.0.1:8093/healthz | grep -q '"database":"connected"'; then break; fi
  sleep 1
done
curl --silent --fail http://127.0.0.1:8093/healthz | grep -q '"database":"connected"'
systemctl is-active --quiet "$service"
stopped=0
base=https://gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com
curl --silent --fail --retry 3 --retry-all-errors "$base/healthz" | grep -q '"database":"connected"'
test "$(curl --silent -o /dev/null -w '%{http_code}' "$base/api/admin/pioneer-innovations")" = 401
test "$(curl --silent -o /dev/null -w '%{http_code}' "$base/pmx-projects.json")" = 404
printf '%s\n' '__SNAPSHOT_HASH__  pmx-projects.json' | sha256sum -c -
trap - ERR
rm -- "$stage/snapshot.br" "$stage/pmx-projects.json"
for ((index=0; index<__CHUNKS__; index++)); do
  printf -v chunk '%s/chunk-%04d' "$stage" "$index"
  rm -- "$chunk"
done
printf '\nPMX_DAILY_PUBLICATION_OK __SNAPSHOT_HASH__\n'
