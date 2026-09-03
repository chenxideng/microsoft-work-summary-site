#!/usr/bin/env bash
set -euo pipefail
mysql ai_playbook_auth <<'SQL'
DELETE FROM auth_events WHERE email LIKE 'copilot-test-%@example.com' OR email LIKE 'pending-test-%@example.com';
DELETE FROM users WHERE email LIKE 'copilot-test-%@example.com' OR email LIKE 'pending-test-%@example.com';
SELECT COUNT(*) AS remaining_test_events FROM auth_events WHERE email LIKE 'copilot-test-%@example.com' OR email LIKE 'pending-test-%@example.com';
SELECT COUNT(*) AS remaining_test_users FROM users WHERE email LIKE 'copilot-test-%@example.com' OR email LIKE 'pending-test-%@example.com';
SQL
