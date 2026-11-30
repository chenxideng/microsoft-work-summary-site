#!/usr/bin/env bash
# AI Consumption Control Tower v@VERSION@; verified, regular-file-only payload.
set -Eeuo pipefail
readonly PAYLOAD_SHA256='@PAYLOAD_SHA256@'
readonly PAYLOAD_LINE=52
work=''
valid_work_path() { [[ "${work}" =~ ^/tmp/aict-wrapper\.[A-Za-z0-9]{8}$ ]]; }
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "${work}" ]]; then
    if ! valid_work_path || [[ -L "${work}" ]]; then
      printf 'ERROR: Unsafe temporary cleanup path refused.\n' >&2; status=1
    elif ! rm -rf -- "${work}"; then
      printf 'ERROR: Temporary extraction cleanup failed.\n' >&2; status=1
    fi
  fi
  exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for command in tail sha256sum tar mktemp mkdir bash rm; do
  command -v "${command}" >/dev/null 2>&1 || { printf 'ERROR: Required command unavailable.\n' >&2; exit 1; }
done
work="$(mktemp -d /tmp/aict-wrapper.XXXXXXXX)"
valid_work_path && [[ -d "${work}" && ! -L "${work}" ]] || { printf 'ERROR: Unsafe temporary directory.\n' >&2; exit 1; }
mkdir -- "${work}/package"
tail -n +"${PAYLOAD_LINE}" -- "${BASH_SOURCE[0]}" > "${work}/payload.tar.gz"
printf '%s  %s\n' "${PAYLOAD_SHA256}" "${work}/payload.tar.gz" | sha256sum --check --strict -
# Reject absolute/traversal paths and ambiguous escaped names before extraction.
tar --list --gzip --absolute-names --quoting-style=escape --file "${work}/payload.tar.gz" |
while IFS= read -r member; do
  [[ "${member}" =~ ^[A-Za-z0-9._/-]+$ && "${member}" != /* && "/${member}/" != *"/../"* ]] || { printf 'ERROR: Unsafe archive path.\n' >&2; exit 1; }
done
tar --list --verbose --gzip --absolute-names --quoting-style=escape --numeric-owner --file "${work}/payload.tar.gz" |
while IFS= read -r entry; do
  [[ "${entry:0:1}" == '-' || "${entry:0:1}" == 'd' ]] || { printf 'ERROR: Unsupported archive entry type.\n' >&2; exit 1; }
done
tar --extract --gzip --no-same-owner --file "${work}/payload.tar.gz" --directory "${work}/package"
# Verification changes CWD only in the subshell.
(
  cd -- "${work}/package"
  sha256sum --check --strict SHA256SUMS
)
# Keep caller CWD and original stdin/TTY for relative --bootstrap.
bash "${work}/package/install-vm.sh" "$@"
exit $?
# Header has 51 lines; the verified payload begins at line 52.
# Runtime credentials/keys are never embedded in the payload.
# End of installer header.
