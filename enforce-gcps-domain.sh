#!/usr/bin/env bash
set -euo pipefail

python3 - <<'PY'
from pathlib import Path
p = Path('/etc/caddy/Caddyfile')
s = p.read_text()

# Remove any previous block for the requested gcps hostname.
start = 'gcps-gcr-hk-partners.charlesdeng.eastasia.cloudapp.azure.com {'
while start in s:
    i = s.index(start)
    j = s.find('\n}', i)
    if j == -1:
        break
    s = s[:i].rstrip() + '\n\n' + s[j+3:].lstrip('\n')

block = '''gcps-gcr-hk-partners.charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  tls internal
  reverse_proxy 127.0.0.1:8093
}
'''

s = s.rstrip() + '\n\n' + block + '\n'
p.write_text(s)
PY

caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
