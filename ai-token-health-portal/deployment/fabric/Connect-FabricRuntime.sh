#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
set -Eeuo pipefail

main() {
  local action="${1:---check}" root=/var/www/ai-token-health-portal
  local environment=/etc/ai-consumption-control-tower.env
  local service=ai-consumption-control-tower.service
  local work backup="" app user deadline ready=false cleanup_trap rollback_trap
  local -a command=()
  [[ "${EUID}" == 0 ]] || { echo 'Runtime configuration requires sudo.' >&2; return 1; }
  [[ "$#" -le 1 && ( "${action}" == --check || "${action}" == --apply ) ]] ||
    { echo 'Use --check or explicit --apply; supply non-secret runtime JSON on stdin.' >&2; return 1; }
  local lock=/run/lock/ai-consumption-control-tower-deploy.lock
  if [[ ! -e "${lock}" && ! -L "${lock}" ]]; then
    (umask 077; set -o noclobber; : > "${lock}") ||
      { echo 'Cannot safely create the platform deployment lock.' >&2; return 1; }
  fi
  [[ -f "${lock}" && ! -L "${lock}" && "$(stat -c %u "${lock}")" == 0 ]] ||
    { echo 'The platform deployment lock has unsafe ownership or type.' >&2; return 1; }
  exec 9<>"${lock}"
  flock -n 9 || { echo 'Another platform deployment is running.' >&2; return 1; }
  app="$(readlink -f "${root}/current")"
  [[ "${app}" == "${root}/releases/"* && -d "${app}" ]] ||
    { echo 'The current platform release is outside the managed source/installer architecture.' >&2; return 1; }
  user="$(systemctl show "${service}" --property=User --value)"
  [[ "${user}" =~ ^[a-z_][a-z0-9_-]*$ && "${user}" != root ]] ||
    { echo 'An existing non-root service user is required.' >&2; return 1; }
  if [[ -x "${app}/control-tower" && ! -L "${app}/control-tower" ]]; then
    command=("${app}/control-tower")
  elif [[ -x "${app}/runtime/node_modules/node/bin/node" &&
    -f "${app}/compiled-entry.js" && ! -L "${app}/compiled-entry.js" ]]; then
    command=("${app}/runtime/node_modules/node/bin/node" "${app}/compiled-entry.js")
  else
    echo 'Install the runtime-capable platform release before configuring Fabric.' >&2
    return 1
  fi
  work="$(mktemp -d /tmp/aict-runtime.XXXXXXXX)"
  cleanup() {
    local status="${1}" work="${2}"
    trap - EXIT
    if [[ "${work}" =~ ^/tmp/aict-runtime\.[A-Za-z0-9]{8}$ &&
      -d "${work}" && ! -L "${work}" ]]; then
      rm -f -- "${work}/context.json" "${work}/result.json" "${work}/health.json" ||
        { echo 'Runtime temporary-file cleanup failed.' >&2; exit 1; }
      rmdir -- "${work}" ||
        { echo 'Unexpected runtime temporary-directory content; inspect it privately.' >&2; exit 1; }
    else
      echo 'Unexpected runtime temporary directory; cleanup stopped.' >&2
      exit 1
    fi
    exit "${status}"
  }
  printf -v cleanup_trap 'cleanup "$?" %q' "${work}"
  trap "${cleanup_trap}" EXIT
  head -c 65537 > "${work}/context.json"
  [[ "$(wc -c < "${work}/context.json")" -le 65536 ]] ||
    { echo 'Runtime JSON exceeds 64 KiB.' >&2; exit 1; }
  runuser -u "${user}" -- "${command[@]}" --fabric-runtime-check \
    < "${work}/context.json" > "${work}/result.json"
  if [[ "${action}" == --check ]]; then
    python3 - "${work}/result.json" "${user}" <<'PY'
import json,sys
with open(sys.argv[1]) as source:
    result=json.load(source)
result.pop('environment')
result.update(configurationActivated=False,serviceUser=sys.argv[2])
print(json.dumps(result))
PY
    exit 0
  fi
  [[ ! -L /var/backups/ai-consumption-control-tower ]]
  install -d -o root -g root -m 700 /var/backups/ai-consumption-control-tower
  backup="$(mktemp -d "/var/backups/ai-consumption-control-tower/$(date -u +%Y%m%dT%H%M%SZ)-runtime.XXXXXXXX")"
  rollback() {
    local status="${1}" backup="${2}" app="${3}" environment="${4}" service="${5}" root="${6}"
    local rollback_ready=false rollback_deadline
    trap - ERR
    echo 'Fabric runtime activation failed; performing guarded environment rollback.' >&2
    if [[ "$(readlink -f "${root}/current")" != "${app}" ]]; then
      echo "Another release was activated; inspect the retained backup: ${backup}" >&2
      exit "${status}"
    fi
    if [[ -f "${backup}/environment-before" && -f "${backup}/environment-after" ]]; then
      if cmp -s "${environment}" "${backup}/environment-after"; then
        cp -p "${backup}/environment-before" "${environment}" ||
          { echo "Environment rollback failed: ${backup}" >&2; exit 1; }
        systemctl restart "${service}" ||
          { echo "Service restart after rollback failed: ${backup}" >&2; exit 1; }
        rollback_deadline="$(( SECONDS + 60 ))"
        while (( SECONDS < rollback_deadline )); do
          if curl --connect-timeout 2 --max-time 4 --fail --silent --show-error \
            http://127.0.0.1:8096/ai-finops/healthz > "${backup}/rollback-health.json"; then
            if python3 - "${backup}/rollback-health.json" <<'PY'
import json,sys
with open(sys.argv[1]) as source:
    health=json.load(source)
sys.exit(0 if health.get('status')=='ok' and health.get('portalLoginEnabled') else 1)
PY
            then
              rollback_ready=true
              break
            fi
          fi
          sleep 1
        done
        [[ "${rollback_ready}" == true ]] ||
          { echo "Rollback environment restored but website health is not ready: ${backup}" >&2; exit 1; }
        echo 'Restored website health verified after runtime rollback.' >&2
      elif ! cmp -s "${environment}" "${backup}/environment-before"; then
        echo "Environment changed externally; manual rollback required: ${backup}" >&2
        exit 1
      fi
    fi
    exit "${status}"
  }
  printf -v rollback_trap 'rollback "$?" %q %q %q %q %q' "${backup}" "${app}" "${environment}" "${service}" "${root}"
  trap "${rollback_trap}" ERR
  python3 - "${environment}" "${backup}" "${work}/result.json" "${app}" <<'PY'
import json,os,stat,sys
from pathlib import Path
environment,backup,result_file,release=map(Path,sys.argv[1:])
metadata=environment.lstat()
if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid!=0 or stat.S_IMODE(metadata.st_mode)!=0o600:
    raise ValueError('The existing service environment must be a regular root-owned 0600 file')
result=json.loads(result_file.read_text())
values=result['environment']
allowed={'ALERT_SQL_SERVER','ALERT_SQL_DATABASE','ALERT_TENANT_ID','ALERT_SQL_AUTH_TENANT_ID',
 'ALERT_SQL_CLIENT_ID','ALERT_SQL_CERTIFICATE_PATH','FABRIC_RUNTIME_VERIFY_ON_START',
 'FABRIC_RUNTIME_USAGE_ENABLED','FABRIC_SQL_SERVER','FABRIC_SQL_DATABASE','FABRIC_SQL_AUTH_MODE',
 'FABRIC_SQL_AUTH_TENANT_ID','FABRIC_SQL_CLIENT_ID','FABRIC_SQL_CERTIFICATE_PATH',
 'FABRIC_BUSINESS_CONFIG_ENABLED'}
if not values or set(values)-allowed or any(not isinstance(value,str) or '\n' in value or '\r' in value or '\x00' in value for value in values.values()):
    raise ValueError('Unexpected runtime environment output')
before=environment.read_bytes()
lines=before.decode('utf-8').splitlines(keepends=True)
seen=set()
out=[]
existing={}
for line in lines:
    key,separator,value=line.rstrip('\r\n').partition('=')
    if separator:
        existing[key]=value.strip().strip('"').strip("'")
    if separator and key in values:
        if key in seen:
            raise ValueError('Duplicate runtime environment key: '+key)
        seen.add(key)
        out.append(key+'='+json.dumps(values[key])+'\n')
    else:
        out.append(line)
if existing.get('ALERT_MONITOR_ENABLED')=='true' and existing.get('ALERT_TENANT_ID','').lower()!=values['ALERT_TENANT_ID'].lower():
    raise ValueError('Stop and verify the separately authorized background monitor before changing its application tenant')
if existing.get('FABRIC_BUSINESS_CONFIG_ENABLED')=='true' and values.get('FABRIC_BUSINESS_CONFIG_ENABLED')!='true':
    raise ValueError('Preserve the explicit -EnableBusinessConfiguration option when reconnecting an enabled configuration store')
if out and not out[-1].endswith('\n'):
    out[-1]+='\n'
out.extend(key+'='+json.dumps(values[key])+'\n' for key in sorted(set(values)-seen))
after=''.join(out).encode('utf-8')
for name,data in [('environment-before',before),('environment-after',after)]:
    with os.fdopen(os.open(backup/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as target:
        target.write(data)
if environment.read_bytes()!=before or Path('/var/www/ai-token-health-portal/current').resolve()!=release:
    raise ValueError('The service environment or current release changed during verification')
temporary=Path(str(environment)+'.runtime-'+backup.name.rsplit('.',1)[1])
try:
    with os.fdopen(os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as target:
        target.write(after)
    if environment.read_bytes()!=before:
        raise ValueError('The service environment changed before activation')
    os.replace(temporary,environment)
finally:
    if temporary.exists():
        temporary.unlink()
PY
  systemctl restart "${service}"
  deadline="$(( SECONDS + 120 ))"
  while (( SECONDS < deadline )); do
    if curl --connect-timeout 2 --max-time 4 --fail --silent --show-error \
      http://127.0.0.1:8096/ai-finops/healthz > "${work}/health.json"; then
      if python3 - "${work}/health.json" "${work}/result.json" <<'PY'
import json,sys
with open(sys.argv[1]) as source:
    health=json.load(source)
with open(sys.argv[2]) as source:
    result=json.load(source)
ready=(health.get('fabricRuntime',{}).get('status')=='connected'
       and health.get('alerts',{}).get('database')=='connected')
if result['usageView']=='ready':
    ready=ready and health.get('database')=='connected'
sys.exit(0 if ready else 1)
PY
      then
        ready=true
        break
      fi
    fi
    sleep 2
  done
  [[ "${ready}" == true ]]
  systemctl is-active --quiet "${service}"
  [[ "$(readlink -f "${root}/current")" == "${app}" ]]
  cmp -s "${environment}" "${backup}/environment-after"
  trap - ERR
  python3 - "${work}/result.json" "${backup}" "${user}" <<'PY'
import json,sys
with open(sys.argv[1]) as source:
    result=json.load(source)
result.pop('environment')
result.update(configurationActivated=True,serviceStartupVerified=True,
              rollbackBackup=sys.argv[2],serviceUser=sys.argv[3])
print(json.dumps(result))
PY
  exit 0
}

main "$@"
