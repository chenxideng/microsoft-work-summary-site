#!/usr/bin/env bash
set -euo pipefail

python3 - <<'PY'
from pathlib import Path
p = Path('/etc/caddy/Caddyfile')
s = p.read_text()
old_domains = [
    'gcps-gcr-hk-partners.charlesdeng.eastasia.cloudapp.azure.com',
    'gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com',
]
for domain in old_domains:
    start = domain + ' {'
    while start in s:
        begin = s.index(start)
        depth = 0
        end = None
        for index in range(begin, len(s)):
            if s[index] == '{':
                depth += 1
            elif s[index] == '}':
                depth -= 1
                if depth == 0:
                    end = index + 1
                    break
        if end is None:
            break
        s = s[:begin].rstrip() + '\n\n' + s[end:].lstrip('\n')

block = '''gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com {
  encode gzip
  reverse_proxy 127.0.0.1:8093
}
'''
p.write_text(s.rstrip() + '\n\n' + block)
PY

caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
