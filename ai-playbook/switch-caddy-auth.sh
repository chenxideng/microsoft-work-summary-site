#!/usr/bin/env bash
set -euo pipefail
cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-ai-playbook-auth
python3 - <<'PY'
from pathlib import Path
p = Path('/etc/caddy/Caddyfile')
s = p.read_text()
old = '''oneplaybook-charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  root * /var/www/ai-playbook
  file_server
}
'''
new = '''oneplaybook-charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  reverse_proxy 127.0.0.1:8091
}
'''
if old not in s and new not in s:
    raise SystemExit('target Caddy block not found')
if old in s:
    p.write_text(s.replace(old, new))
PY
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
systemctl is-active caddy
sed -n '/oneplaybook-charlesdeng/,/}/p' /etc/caddy/Caddyfile
