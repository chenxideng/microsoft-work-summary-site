#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation.
# SPDX-License-Identifier: MIT
set -Eeuo pipefail

readonly APP_ROOT=/var/www/ai-token-health-portal
readonly BACKUP_ROOT=/var/backups/ai-consumption-control-tower
readonly SERVICE=ai-consumption-control-tower.service
readonly ENV_FILE=/etc/ai-consumption-control-tower.env
readonly CADDY_FILE=/etc/caddy/Caddyfile
readonly SITE_FILE=/etc/caddy/ai-consumption-control-tower/portal.caddy
readonly MANAGED_DOMAIN="${APP_ROOT}/compiled-deployment.domain"
readonly IMPORT_LINE='import /etc/caddy/ai-consumption-control-tower/*.caddy'

fail() { printf 'ERROR: %s\n' "${1}" >&2; return 1; }

usage() {
  cat <<'HELP'
Usage: sudo bash control-tower.run [--domain VM_DNS_NAME]
  --domain NAME       Azure VM DNS name or existing DNS; prompted if omitted
  --username NAME     Initial superadmin username (default: superadmin)
  --bootstrap FILE    Private company-bootstrap.json from your company ZIP
  --password-stdin    Read the initial password from stdin, not argv
  --check             Verify package and OS without changing the VM
  --rollback PATH     Restore a retained deployment backup
  --help              Show this help
Existing compiled installations keep their credentials on update.
No purchased domain or website SSL certificate is required.
Use Azure's built-in VM DNS name. Caddy manages HTTPS automatically.
The hostname localhost is for isolated tests only.
HELP
}

restore_file() {
  local target="${1}" before="${2}" after="${3}"
  [[ -f "${after}" ]] || return 0
  if [[ -f "${target}" ]] && cmp -s "${target}" "${after}"; then
    if [[ -f "${before}" ]]; then
      cp -p "${before}" "${target}" || return 1
    else
      rm -- "${target}" || return 1
    fi
  elif [[ -f "${before}" && -f "${target}" ]] &&
    cmp -s "${target}" "${before}"; then
    return 0
  elif [[ ! -e "${target}" && ! -f "${before}" ]]; then
    return 0
  else
    fail "File changed outside this deployment; retained it: ${target}"
  fi
}

restore_backup() {
  local backup="${1}" previous activated current target name
  [[ "${backup}" =~ ^/var/backups/ai-consumption-control-tower/[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ ]] ||
    { fail "Unexpected backup path."; return 1; }
  [[ -d "${backup}" && ! -L "${backup}" &&
    -f "${backup}/previous-release" && -f "${backup}/activated-release" ]] ||
    { fail "Backup is incomplete."; return 1; }
  previous="$(cat "${backup}/previous-release")"
  activated="$(cat "${backup}/activated-release")"
  [[ "${activated}" == "${APP_ROOT}/releases/"* &&
    ( -z "${previous}" || "${previous}" == "${APP_ROOT}/releases/"* ) ]] ||
    { fail "Backup contains an unexpected release path."; return 1; }
  current="$(readlink -f "${APP_ROOT}/current")" || return 1
  [[ "${current}" == "${activated}" || "${current}" == "${previous}" ]] ||
    { fail "Current release changed externally; automatic rollback stopped."; return 1; }
  if systemctl is-active --quiet "${SERVICE}"; then
    systemctl stop "${SERVICE}" || return 1
  fi
  if [[ -z "${previous}" &&
    -f "/etc/systemd/system/${SERVICE}" ]]; then
    systemctl disable "${SERVICE}" || return 1
  fi
  if [[ -n "${previous}" ]]; then
    [[ -x "${previous}/control-tower" ]] ||
      { fail "Previous executable is missing."; return 1; }
    ln -sfn "${previous}" "${APP_ROOT}/current" || return 1
  elif [[ -L "${APP_ROOT}/current" ]]; then
    rm -- "${APP_ROOT}/current" || return 1
  fi
  for name in service caddy site domain environment; do
    if [[ ( "${name}" == domain || "${name}" == environment ) &&
      -z "${previous}" ]]; then
      continue
    fi
    case "${name}" in
      service) target="/etc/systemd/system/${SERVICE}" ;;
      caddy) target="${CADDY_FILE}" ;;
      site) target="${SITE_FILE}" ;;
      domain) target="${MANAGED_DOMAIN}" ;;
      environment) target="${ENV_FILE}" ;;
    esac
    restore_file "${target}" "${backup}/${name}-before" \
      "${backup}/${name}-after" || return 1
  done
  systemctl daemon-reload || return 1
  if [[ -n "${previous}" ]]; then
    systemctl restart "${SERVICE}" || return 1
    systemctl is-active --quiet "${SERVICE}" || return 1
    curl --connect-timeout 5 --max-time 15 --retry-max-time 90 --fail --silent --show-error --retry 20 --retry-connrefused \
      --retry-delay 1 \
      http://127.0.0.1:8096/ai-finops/healthz |
      jq -e '.status == "ok" and .portalLoginEnabled == true' \
        >/dev/null || return 1
  fi
  caddy validate --config "${CADDY_FILE}" --adapter caddyfile || return 1
  if systemctl is-active --quiet caddy; then
    systemctl reload caddy || return 1
  fi
  printf 'Rollback completed. Backup retained: %s\n' "${backup}"
}

main() {
  local domain="" username=superadmin password_stdin=false check=false rollback=""
  local bootstrap="" company_environment="" username_set=false caddy_installed=false
  local package_dir stamp backup release old_release="" password="" confirm=""
  local verifier="" candidate active=false site_active=false
  local -a missing_packages=()
  while (( $# )); do
    case "${1}" in
      --domain|--username|--rollback|--bootstrap)
        [[ -n "${2:-}" && "${2}" != --* ]] ||
          { fail "${1} requires a value."; return 1; }
        case "${1}" in
          --domain) domain="${2,,}" ;;
          --username) username="${2}"; username_set=true ;;
          --rollback) rollback="${2}" ;;
          --bootstrap) bootstrap="${2}" ;;
        esac
        shift 2 ;;
      --password-stdin) password_stdin=true; shift ;;
      --check) check=true; shift ;;
      --help|-h) usage; return 0 ;;
      *) fail "Unknown option: ${1}"; return 1 ;;
    esac
  done
  if [[ -n "${rollback}" ]]; then
    [[ "${EUID}" == 0 ]] || { fail "Rollback requires sudo."; return 1; }
    exec 9>/run/lock/ai-consumption-control-tower-deploy.lock
    flock -n 9 || { fail "Another deployment is running."; return 1; }
    restore_backup "${rollback}"
    return
  fi
  package_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ "${ID}" == ubuntu &&
    ( "${VERSION_ID}" == 22.04 || "${VERSION_ID}" == 24.04 ) &&
    "$(uname -m)" == x86_64 ]] ||
    { fail "Use Ubuntu 22.04 or 24.04 x64."; return 1; }
  [[ -f "${package_dir}/control-tower" &&
    -f "${package_dir}/dist/index.html" &&
    -f "${package_dir}/release.json" ]] ||
    { fail "Compiled deployment package is incomplete."; return 1; }
  [[ -x "${package_dir}/control-tower" ]] ||
    { fail "Compiled executable cannot run here. The temporary filesystem must allow execution."; return 1; }
  "${package_dir}/control-tower" --version
  if [[ -n "${bootstrap}" ]]; then
    [[ -f "${bootstrap}" && ! -L "${bootstrap}" &&
      "${password_stdin}" == false && "${username_set}" == false ]] ||
      { fail "Use a regular company bootstrap file without username/password overrides."; return 1; }
    company_environment="$("${package_dir}/control-tower" \
      --bootstrap-environment < "${bootstrap}")"
    username=superadmin
  fi
  if [[ "${check}" == true ]]; then
    echo "Compiled package and OS checks passed. No VM settings changed."
    return
  fi
  [[ "${EUID}" == 0 ]] || { fail "Installation requires sudo."; return 1; }
  [[ -d /run/systemd/system ]] ||
    { fail "The VM must run systemd."; return 1; }
  exec 9>/run/lock/ai-consumption-control-tower-deploy.lock
  flock -n 9 || { fail "Another deployment is running."; return 1; }
  if [[ -z "${domain}" ]]; then
    read -r -p 'Azure VM DNS name (or existing DNS name): ' domain </dev/tty
    domain="${domain,,}"
  fi
  [[ "${domain}" == localhost ||
    "${domain}" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$ ]] ||
    { fail "Provide a DNS name without scheme, path or port."; return 1; }
  [[ "${username}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] ||
    { fail "Username must contain 1-64 simple characters."; return 1; }
  if [[ -f "${MANAGED_DOMAIN}" ]]; then
    [[ "$(cat "${MANAGED_DOMAIN}")" == "${domain}" ]] ||
      { fail "Managed domain differs. Refusing an implicit hostname change."; return 1; }
    if [[ -e "${APP_ROOT}/current" ]]; then
      [[ -L "${APP_ROOT}/current" &&
        -x "${APP_ROOT}/current/control-tower" ]] ||
        { fail "Existing current path is not a compiled release."; return 1; }
      old_release="$(readlink -f "${APP_ROOT}/current")"
      [[ "${old_release}" == "${APP_ROOT}/releases/"* ]] ||
        { fail "Existing release is outside the managed root."; return 1; }
    fi
  elif [[ -e "/etc/systemd/system/${SERVICE}" || -e "${APP_ROOT}" ||
    -e "${ENV_FILE}" || -e "${SITE_FILE}" ]]; then
    fail "Existing installation is not managed by this executable installer. Nothing was overwritten."
    return 1
  fi
  if [[ -n "${old_release}" ]]; then
    [[ -f "${ENV_FILE}" ]] ||
      { fail "Existing installation is not managed by this executable installer. Nothing was overwritten."; return 1; }
  fi
  if [[ "${domain}" != localhost ]]; then
    getent ahosts "${domain}" >/dev/null ||
      { fail "DNS does not resolve. Point the name to this VM first."; return 1; }
  fi
  if ss -ltnH '( sport = :8096 )' | grep -q .; then
    [[ -n "${old_release}" ]] ||
      { fail "Port 8096 is occupied by another application."; return 1; }
  fi
  if ss -ltnH '( sport = :80 or sport = :443 )' | grep -q .; then
    systemctl is-active --quiet caddy ||
      { fail "Ports 80/443 are occupied by a non-Caddy service."; return 1; }
  fi
  if [[ -n "${company_environment}" && -f "${ENV_FILE}" ]]; then
    local company_id
    company_id="$(printf '%s\n' "${company_environment}" |
      sed -n 's/^CONTROL_INSTALLATION_ID=//p')"
    grep -Fxq "CONTROL_INSTALLATION_ID=${company_id}" "${ENV_FILE}" ||
      { fail "Company identity differs from the installed company. Nothing was overwritten."; return 1; }
  fi
  if [[ ! -f "${ENV_FILE}" && -z "${company_environment}" ]]; then
    if [[ "${password_stdin}" == true ]]; then
      IFS= read -r password ||
        { fail "Supply one newline-terminated password on stdin."; return 1; }
    else
      read -r -s -p 'Initial portal password (12+ UTF-8 bytes): ' \
        password </dev/tty
      printf '\n'
      read -r -s -p 'Confirm password: ' confirm </dev/tty
      printf '\n'
      [[ "${password}" == "${confirm}" ]] ||
        { unset password confirm; fail "Passwords do not match."; return 1; }
    fi
    [[ "$(printf '%s' "${password}" | wc -c)" -ge 12 &&
      "$(printf '%s' "${password}" | wc -c)" -le 1024 ]] ||
      { unset password confirm; fail "Use 12-1024 UTF-8 password bytes."; return 1; }
    verifier="$(printf '%s\n' "${password}" |
      "${package_dir}/control-tower" --hash-password)"
    unset password confirm
    [[ "${verifier}" =~ ^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$ ]] ||
      { unset verifier; fail "Password verifier generation failed."; return 1; }
  fi
  export DEBIAN_FRONTEND=noninteractive
  command -v curl >/dev/null || missing_packages+=(curl)
  command -v jq >/dev/null || missing_packages+=(jq)
  [[ -f /etc/ssl/certs/ca-certificates.crt ]] ||
    missing_packages+=(ca-certificates)
  if (( ${#missing_packages[@]} )); then
    apt-get update
    apt-get install -y --no-install-recommends "${missing_packages[@]}"
  fi
  if ! command -v caddy >/dev/null; then
    caddy_installed=true
    apt-get update
    if apt-cache policy caddy | grep -Eq 'Candidate: [0-9]'; then
      apt-get install -y --no-install-recommends caddy
    else
      # Minimal Ubuntu 22.04 images may not provide Caddy in enabled archives.
      [[ ! -e /etc/apt/sources.list.d/aict-caddy-stable.list &&
        ! -e /usr/share/keyrings/aict-caddy-stable.gpg ]] ||
        { fail "Existing Caddy repository files require manual review."; return 1; }
      apt-get install -y --no-install-recommends gpg
      local caddy_key
      caddy_key="$(mktemp /tmp/aict-caddy-key.XXXXXXXX)"
      if ! curl --connect-timeout 10 --max-time 60 --fail --silent --show-error --location \
        https://dl.cloudsmith.io/public/caddy/stable/gpg.key -o "${caddy_key}"; then
        rm -- "${caddy_key}"
        fail "Could not obtain the official Caddy signing key."
        return 1
      fi
      if ! gpg --batch --dearmor --output "${caddy_key}.gpg" "${caddy_key}"; then
        rm -f -- "${caddy_key}" "${caddy_key}.gpg"
        fail "The official Caddy signing key could not be validated."
        return 1
      fi
      install -m 644 "${caddy_key}.gpg" /usr/share/keyrings/aict-caddy-stable.gpg
      rm -- "${caddy_key}" "${caddy_key}.gpg"
      printf '%s\n' 'deb [signed-by=/usr/share/keyrings/aict-caddy-stable.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main' \
        > /etc/apt/sources.list.d/aict-caddy-stable.list
      chmod 644 /etc/apt/sources.list.d/aict-caddy-stable.list
      apt-get update
      apt-get install -y --no-install-recommends caddy
    fi
  fi
  [[ -f "${CADDY_FILE}" ]] ||
    { fail "Caddy must use /etc/caddy/Caddyfile."; return 1; }
  systemctl cat caddy | grep -Fq -- '--config /etc/caddy/Caddyfile' ||
    { fail "Custom Caddy service configuration requires manual integration."; return 1; }
  if [[ "${caddy_installed}" == false ]] &&
    ! systemctl is-active --quiet caddy; then
    fail "Existing Caddy is stopped. Start it explicitly before installing."
    return 1
  fi
  if ! getent passwd aict-service >/dev/null; then
    adduser --system --group --no-create-home aict-service
  fi
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "${BACKUP_ROOT}" "${APP_ROOT}/releases" \
    /etc/caddy/ai-consumption-control-tower
  backup="$(mktemp -d "${BACKUP_ROOT}/${stamp}-XXXXXXXX")"
  chmod 700 "${backup}"
  release="$(mktemp -d "${APP_ROOT}/releases/${stamp}-XXXXXXXX")"
  printf '%s\n' "${old_release}" > "${backup}/previous-release"
  printf '%s\n' "${release}" > "${backup}/activated-release"
  for candidate in service caddy site domain environment; do
    case "${candidate}" in
      service) candidate="/etc/systemd/system/${SERVICE}" ;;
      caddy) candidate="${CADDY_FILE}" ;;
      site) candidate="${SITE_FILE}" ;;
      domain) candidate="${MANAGED_DOMAIN}" ;;
      environment) candidate="${ENV_FILE}" ;;
    esac
    if [[ -f "${candidate}" ]]; then
      case "${candidate}" in
        "/etc/systemd/system/${SERVICE}") cp -p "${candidate}" "${backup}/service-before" ;;
        "${CADDY_FILE}") cp -p "${candidate}" "${backup}/caddy-before" ;;
        "${SITE_FILE}") cp -p "${candidate}" "${backup}/site-before" ;;
        "${MANAGED_DOMAIN}") cp -p "${candidate}" "${backup}/domain-before" ;;
        "${ENV_FILE}") cp -p "${candidate}" "${backup}/environment-before" ;;
      esac
    fi
  done
  deployment_error() {
    local status="${?}"
    trap - ERR
    echo "Deployment failed. Restoring only this deployment's files." >&2
    if [[ "${active}" == true || "${site_active}" == true ]]; then
      if ! restore_backup "${backup}"; then
        echo "Automatic rollback incomplete. Review backup: ${backup}" >&2
      fi
    elif ! restore_file "/etc/systemd/system/${SERVICE}" \
      "${backup}/service-before" "${backup}/service-after"; then
      echo "Unit restoration incomplete. Review backup: ${backup}" >&2
    fi
    if [[ -n "${old_release}" ||
      ( "${active}" == false && "${site_active}" == false ) ]]; then
      restore_file "${ENV_FILE}" "${backup}/environment-before" \
        "${backup}/environment-after" ||
        echo "Environment changed externally; retained it." >&2
    fi
    unset verifier
    exit "${status}"
  }
  trap deployment_error ERR
  cp -a "${package_dir}/." "${release}/"
  chown -R root:aict-service "${release}"
  find "${release}" -type d -exec chmod 750 {} +
  find "${release}" -type f -exec chmod 640 {} +
  chmod 750 "${release}/control-tower"
  if [[ ! -f "${ENV_FILE}" ]]; then
    umask 077
    printf '%s\n' 'PORT=8096' 'BASE_PATH=/ai-finops' 'USD_HKD_RATE=7.8' \
      'PORTAL_STATE_PATH=/var/lib/ai-consumption-control-tower/portal.sqlite' \
      "AZURE_PORTAL_ORIGIN=https://${domain}" \
      'ALERT_MONITOR_ENABLED=false' > "${backup}/environment-after"
    if [[ -n "${company_environment}" ]]; then
      printf '%s\n' "${company_environment}" >> "${backup}/environment-after"
    else
      printf '%s\n' 'PORTAL_LOGIN_REQUIRED=true' \
        "PORTAL_LOGIN_USERNAME=${username}" \
        "PORTAL_LOGIN_PASSWORD_HASH=${verifier}" \
        'PORTAL_INITIAL_PASSWORD_CHANGE=true' 'CONTROL_EDITION=customer' \
        >> "${backup}/environment-after"
    fi
    chmod 600 "${backup}/environment-after"
    cp -p "${backup}/environment-after" "${ENV_FILE}"
  else
    cp -p "${ENV_FILE}" "${backup}/environment-after"
    if ! grep -q '^PORTAL_STATE_PATH=' "${ENV_FILE}"; then
      printf '\n%s\n' \
        'PORTAL_STATE_PATH=/var/lib/ai-consumption-control-tower/portal.sqlite' \
        'CONTROL_EDITION=customer' 'PORTAL_INITIAL_PASSWORD_CHANGE=false' \
        >> "${backup}/environment-after"
    fi
    cmp -s "${ENV_FILE}" "${backup}/environment-before" ||
      { fail "Environment changed externally during staging."; return 1; }
    cp -p "${backup}/environment-after" "${ENV_FILE}"
  fi
  unset verifier company_environment
  cat > "${backup}/service-after" <<'UNIT'
[Unit]
Description=AI Consumption Control Tower (compiled executable)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=aict-service
Group=aict-service
WorkingDirectory=/var/www/ai-token-health-portal/current
Environment=NODE_ENV=production
EnvironmentFile=/etc/ai-consumption-control-tower.env
ExecStart=/var/www/ai-token-health-portal/current/control-tower
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
UMask=0077
StateDirectory=ai-consumption-control-tower
StateDirectoryMode=0700

[Install]
WantedBy=multi-user.target
UNIT
  cat > "${backup}/site-after" <<SITE
${domain} {
  encode zstd gzip
  @control_tower path /ai-finops /ai-finops/*
  handle @control_tower {
    reverse_proxy 127.0.0.1:8096
  }
  respond 404
}
SITE
  cp -p "${CADDY_FILE}" "${backup}/caddy-after"
  if ! grep -Fxq "${IMPORT_LINE}" "${backup}/caddy-after"; then
    printf '\n%s\n' "${IMPORT_LINE}" >> "${backup}/caddy-after"
  fi
  printf '%s\n' "${domain}" > "${backup}/domain-after"
  install -d -m 700 "${backup}/verify"
  sed "s|${APP_ROOT}/current|${release}|g" "${backup}/service-after" \
    > "${backup}/verify/${SERVICE}"
  systemd-analyze verify "${backup}/verify/${SERVICE}"
  cmp -s "${CADDY_FILE}" "${backup}/caddy-before" ||
    { fail "Caddy changed during deployment. Refusing overwrite."; return 1; }
  active=true
  ln -sfn "${release}" "${APP_ROOT}/current"
  cp -p "${backup}/domain-after" "${MANAGED_DOMAIN}"
  cp -p "${backup}/service-after" "/etc/systemd/system/${SERVICE}"
  systemctl daemon-reload
  systemctl enable "${SERVICE}"
  systemctl restart "${SERVICE}"
  curl --connect-timeout 5 --max-time 15 --retry-max-time 90 --fail --silent --show-error --retry 20 --retry-connrefused \
    --retry-delay 1 http://127.0.0.1:8096/ai-finops/healthz |
    jq -e '.status == "ok" and .portalLoginEnabled == true' \
      > "${backup}/health.json"
  cp -p "${backup}/site-after" "${SITE_FILE}"
  chmod 644 "${SITE_FILE}"
  site_active=true
  caddy validate --config "${backup}/caddy-after" --adapter caddyfile
  cmp -s "${CADDY_FILE}" "${backup}/caddy-before" ||
    { fail "Caddy changed during validation. Refusing overwrite."; return 1; }
  cp -p "${backup}/caddy-after" "${CADDY_FILE}"
  if systemctl is-active --quiet caddy; then
    systemctl reload caddy
  elif [[ "${caddy_installed}" == true ]]; then
    systemctl enable --now caddy
  else
    fail "Caddy stopped during deployment; refusing an implicit restart."
    return 1
  fi
  systemctl is-active --quiet "${SERVICE}" caddy
  if [[ "${domain}" == localhost ]]; then
    candidate=/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt
    for _ in {1..30}; do
      [[ -f "${candidate}" ]] && break
      sleep 1
    done
    curl --connect-timeout 5 --max-time 15 --retry-max-time 90 --cacert "${candidate}" --fail --silent --show-error \
      --retry 30 --retry-connrefused --retry-delay 1 \
      https://localhost/ai-finops/healthz > "${backup}/public-health.json"
  else
    curl --connect-timeout 5 --max-time 15 --retry-max-time 90 --fail --silent --show-error --retry 30 --retry-all-errors \
      --retry-delay 2 "https://${domain}/ai-finops/healthz" \
      > "${backup}/public-health.json"
  fi
  jq -e '.status == "ok" and .portalLoginEnabled == true' \
    "${backup}/public-health.json" >/dev/null
  cp -p "${backup}/domain-after" "${MANAGED_DOMAIN}"
  install -m 700 "${package_dir}/install-vm.sh" \
    /usr/local/sbin/aict-deploy
  trap - ERR
  printf '\nInstalled and HTTPS verified: https://%s/ai-finops/\n' "${domain}"
  printf 'Mode: customer installation; protected use requires online activation. Azure/Fabric require separate configuration.\n'
  printf 'Rollback: sudo aict-deploy --rollback %s\n' "${backup}"
}

main "$@"
