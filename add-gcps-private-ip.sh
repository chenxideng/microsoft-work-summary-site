#!/usr/bin/env bash
set -euo pipefail

NETPLAN_FILE="/etc/netplan/50-cloud-init.yaml"
PRIVATE_IP="10.0.0.8/24"

cp "$NETPLAN_FILE" "${NETPLAN_FILE}.bak-gcps"

python3 - <<'PY'
from pathlib import Path
p = Path('/etc/netplan/50-cloud-init.yaml')
s = p.read_text()
entry = '      - "10.0.0.8/24"\n'
if entry not in s:
    anchor = '      - "10.0.0.7/24"\n'
    if anchor not in s:
        raise SystemExit('Expected netplan address anchor not found')
    p.write_text(s.replace(anchor, anchor + entry))
PY

chmod 600 "$NETPLAN_FILE"
netplan generate
ip address show dev eth0 | grep -q '10.0.0.8/24' || ip address add "$PRIVATE_IP" dev eth0
systemctl reload caddy

ip -4 address show dev eth0
curl -sS http://127.0.0.1:8093/healthz
