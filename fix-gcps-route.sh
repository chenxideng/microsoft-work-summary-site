#!/usr/bin/env bash
set -euo pipefail

CADDY_FILE="/etc/caddy/Caddyfile"
DOMAIN="charlesdeng.eastasia.cloudapp.azure.com"

python3 - <<'PY'
from pathlib import Path
p = Path('/etc/caddy/Caddyfile')
s = p.read_text()
old = '''charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  handle {
    reverse_proxy 127.0.0.1:8080
  }
}
'''
new = '''charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  handle_path /gcps* {
    reverse_proxy 127.0.0.1:8093
  }
  handle {
    reverse_proxy 127.0.0.1:8080
  }
}
'''
if old in s:
    p.write_text(s.replace(old, new))
PY

caddy validate --config "$CADDY_FILE"
systemctl reload caddy
curl -sS https://charlesdeng.eastasia.cloudapp.azure.com/gcps/healthz
