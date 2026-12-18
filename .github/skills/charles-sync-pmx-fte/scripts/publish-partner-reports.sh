#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
if [ -z "${BASH_VERSION:-}" ]; then exec /bin/bash "$0" "$@"; fi
set -Eeuo pipefail

validate_reports() {
  node - "$1" "${stage}/manifest.json" "${2:-all}" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const [directory, manifest, mode] = process.argv.slice(2);
const reports = JSON.parse(fs.readFileSync(manifest)).spdAspReports;
assert.equal(reports.length, 10);
assert.equal(new Set(reports.map(report => report.file)).size, 10);
let verified = 0;
for (const report of reports) {
  assert.ok(report.preserve === undefined || typeof report.preserve === 'boolean');
  if (mode === 'preserved' && report.preserve !== true) continue;
  assert.match(report.file, /^[a-z0-9-]+\.html$/);
  assert.match(report.partnerOneId, /^\d+$/);
  assert.ok(typeof report.legalName === 'string' && report.legalName.length);
  const bytes = fs.readFileSync(path.join(directory, report.file));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), report.sha256);
  const html = bytes.toString('utf8');
  assert.match(html, /<!doctype html|<html/i);
  assert.ok(html.includes(`Partner One ID: ${report.partnerOneId}`));
  assert.ok(html.includes(`Partner: ${report.legalName}`));
  for (const block of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!block[2].trim() || /type\s*=\s*["']application\/(?:ld\+)?json["']/i.test(block[1])) continue;
    new vm.Script(block[2], { filename: report.file });
  }
  verified++;
}
console.log(`Verified ${verified} ${mode === 'preserved' ? 'retained' : 'mapped'} report identities, hashes and scripts.`);
NODE
}

main() {
  local stage='__STAGE__'
  local app=/var/www/gcps-gcr-hk-partners
  local target="${app}/spdasp-reports"
  local incoming="${app}/.spdasp-incoming-${stage##*/}"
  local moved=0
  local activated=0
  local file
  local -a files preserved_files
  umask 077
  exec 9>/var/lock/gcps-spdasp-publication.lock
  flock -n 9
  validate_reports "${stage}"
  mapfile -t files < <(node -e \
    'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).spdAspReports.map(row=>row.file).join("\n"))' \
    "${stage}/manifest.json")
  mapfile -t preserved_files < <(node -e \
    'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).spdAspReports.filter(row=>row.preserve).map(row=>row.file).join("\n"))' \
    "${stage}/manifest.json")
  [[ "${#files[@]}" == 10 ]]
  [[ -d "${target}" && ! -e "${incoming}" && ! -e "${stage}/previous" ]]
  mkdir -m 750 "${incoming}"
  chown --reference="${target}" "${incoming}"
  for file in "${files[@]}"; do
    [[ -f "${target}/${file}" ]]
    if [[ " ${preserved_files[*]} " == *" ${file} "* ]]; then
      cp --preserve=all -- "${target}/${file}" "${incoming}/${file}"
    else
      cp -- "${stage}/${file}" "${incoming}/${file}"
    fi
    chown --reference="${target}/${file}" "${incoming}/${file}"
    chmod --reference="${target}/${file}" "${incoming}/${file}"
  done
  validate_reports "${incoming}"
  (
    cd "${app}"
    sha256sum server.js home.html spdasp-status.html
  ) > "${stage}/application-before.sha256"
  rollback() {
    local result=$?
    trap - ERR
    set +e
    if [[ "${moved}" == 1 ]]; then
      if [[ "${activated}" == 1 ]]; then
        mv -- "${target}" "${stage}/failed-publication" \
          || printf '\nREPORT_ROLLBACK_MOVE_FAILED\n' >&2
      fi
      mv -- "${stage}/previous" "${target}" \
        || printf '\nREPORT_ROLLBACK_RESTORE_FAILED\n' >&2
    fi
    printf '\nPARTNER_REPORT_PUBLICATION_FAILED\n' >&2
    exit "${result}"
  }
  trap rollback ERR
  validate_reports "${target}" preserved
  mv -- "${target}" "${stage}/previous"
  moved=1
  mv -- "${incoming}" "${target}"
  activated=1
  validate_reports "${target}"
  (
    cd "${app}"
    sha256sum -c "${stage}/application-before.sha256"
  )
  curl --silent --show-error --fail --max-time 30 \
    http://127.0.0.1:8093/healthz | grep -q '"database":"connected"'
  local base=https://gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com
  curl --silent --show-error --fail --max-time 30 "${base}/healthz" \
    | grep -q '"database":"connected"'
  [[ "$(curl --silent --max-time 30 -o /dev/null -w '%{http_code}' \
    "${base}/api/spdasp-report")" == 401 ]]
  for file in "${files[@]}"; do
    [[ "$(curl --silent --max-time 30 -o /dev/null -w '%{http_code}' \
      "${base}/spdasp-reports/${file}")" == 404 ]]
  done
  trap - ERR
  printf '\nPARTNER_REPORT_PUBLICATION_OK\n'
}

main "$@"
