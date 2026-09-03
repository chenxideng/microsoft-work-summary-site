#!/usr/bin/env bash
set -euo pipefail
echo SERVICE
systemctl is-active ai-playbook.service || true
echo HEALTH
curl -fsS http://127.0.0.1:8091/healthz || true
echo SUPERADMIN
mysql ai_playbook_auth <<'SQL'
SELECT email,status,role FROM users WHERE email='superadmin@ai-playbook.local';
SHOW COLUMNS FROM users LIKE 'role';
SHOW TABLES LIKE 'site_content_configs';
SQL
