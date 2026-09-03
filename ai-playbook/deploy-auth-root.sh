#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/var/www/ai-playbook
DB_NAME=ai_playbook_auth
DB_USER=ai_playbook_app
APP_PORT=8091
DEPLOY_DIR=/tmp/ai-playbook-deploy

mkdir -p "$APP_DIR/logos"
cp "$DEPLOY_DIR/index.html" "$DEPLOY_DIR/login.html" "$DEPLOY_DIR/server.js" "$DEPLOY_DIR/package.json" "$DEPLOY_DIR/schema.sql" "$APP_DIR/"
rm -rf "$APP_DIR/logos/iq"
mkdir -p "$APP_DIR/logos"
cp -r "$DEPLOY_DIR/logos/iq" "$APP_DIR/logos/"

DB_PASS="$(openssl rand -hex 24)"
TMP_SQL="$(mktemp)"
cat > "$TMP_SQL" <<SQL
CREATE DATABASE IF NOT EXISTS $DB_NAME CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON $DB_NAME.* TO '$DB_USER'@'localhost';
FLUSH PRIVILEGES;
USE $DB_NAME;
SOURCE $APP_DIR/schema.sql;
SQL
mysql < "$TMP_SQL"
rm -f "$TMP_SQL"

cat > "$APP_DIR/.env" <<ENV
NODE_ENV=production
PORT=$APP_PORT
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=$DB_NAME
DB_USER=$DB_USER
DB_PASSWORD=$DB_PASS
SESSION_DAYS=7
ENV

chown -R www-data:www-data "$APP_DIR"
chown root:www-data "$APP_DIR/.env"
chmod 640 "$APP_DIR/.env"

cd "$APP_DIR"
npm install --omit=dev --no-audit --no-fund

cat > /etc/systemd/system/ai-playbook.service <<SERVICE
[Unit]
Description=AI Playbook Auth Portal
After=network.target mysql.service
Wants=mysql.service

[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
ExecStart=/usr/bin/node $APP_DIR/server.js
Restart=always
RestartSec=5
User=www-data
Group=www-data
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=$APP_DIR

[Install]
WantedBy=multi-user.target
SERVICE

systemctl daemon-reload
systemctl enable ai-playbook.service >/dev/null
systemctl restart ai-playbook.service
sleep 2
systemctl is-active ai-playbook.service
curl -fsS "http://127.0.0.1:$APP_PORT/healthz"
