#!/usr/bin/env bash
set -euo pipefail
mysql ai_playbook_auth <<'SQL'
DELETE FROM auth_events WHERE email LIKE 'pending-msg-%@example.com';
DELETE FROM users WHERE email LIKE 'pending-msg-%@example.com';
SELECT COUNT(*) AS remaining_approval_msg_users FROM users WHERE email LIKE 'pending-msg-%@example.com';
SELECT COUNT(*) AS remaining_approval_msg_events FROM auth_events WHERE email LIKE 'pending-msg-%@example.com';
SQL
