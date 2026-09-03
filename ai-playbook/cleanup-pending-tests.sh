#!/usr/bin/env bash
set -euo pipefail
mysql ai_playbook_auth <<'SQL'
DELETE FROM users WHERE email LIKE 'pending-test-%@example.com';
SELECT COUNT(*) AS remaining_pending_tests FROM users WHERE email LIKE 'pending-test-%@example.com';
SELECT email,status,role FROM users WHERE email='superadmin@ai-playbook.local';
SHOW COLUMNS FROM users WHERE Field IN ('status','role','approved_by','approved_at');
SHOW TABLES LIKE 'site_content_configs';
SQL
