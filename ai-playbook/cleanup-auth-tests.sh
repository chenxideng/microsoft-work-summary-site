#!/usr/bin/env bash
set -euo pipefail
mysql ai_playbook_auth <<'SQL'
DELETE FROM users WHERE email LIKE 'copilot-test-%@example.com';
SELECT COUNT(*) AS remaining_test_users FROM users WHERE email LIKE 'copilot-test-%@example.com';
SELECT table_name FROM information_schema.tables WHERE table_schema='ai_playbook_auth' ORDER BY table_name;
SQL
