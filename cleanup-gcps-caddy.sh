#!/usr/bin/env bash
set -euo pipefail

python3 - <<'PY'
from pathlib import Path
p = Path('/etc/caddy/Caddyfile')
s = p.read_text()
block = '''
gcps-gcr-hk-partners.charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  reverse_proxy 127.0.0.1:8093
}
'''
if block in s:
    s = s.replace(block, '\n')
p.write_text(s)
PY

caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
curl -sS -H 'Host: charlesdeng.eastasia.cloudapp.azure.com' http://127.0.0.1/gcps/healthz
