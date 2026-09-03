# Partner Frontier Transformation Portal

This repository contains the source code and static assets for the GCPS GCR HK Partner Frontier Transformation portal. The production application is in `gcps-gcr-hk-partners/` and runs as a Node.js/Express service backed by MySQL.

Production URL: `https://gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com`

## What The Portal Provides

- Microsoft Entra ID and local account sign-in
- Registration, approval, role, and partner-scope access control
- Partner Technical Roadmaps and specialization tracking
- Solution Build, workshop, enablement, and resource workspaces
- Superadmin reporting and Charles Deng Offer Summary
- Deep-to-Scale Motion planning and editable PowerPoint export
- MySQL-backed configuration, plans, events, and reporting data
- Caddy HTTPS reverse proxy and systemd process management

## Repository Layout

| Path | Purpose |
| --- | --- |
| `gcps-gcr-hk-partners/` | Main partner portal application |
| `gcps-gcr-hk-partners/server.js` | Express server, authentication, APIs, and database migrations |
| `gcps-gcr-hk-partners/home.html` | Main authenticated portal UI |
| `gcps-gcr-hk-partners/.env.example` | Required environment-variable template |
| `gcps-gcr-hk-partners/assets/` | Portal images, decks, logos, and downloadable resources |
| `gcps-gcr-hk-partners/data/` | Runtime uploads/reports; intentionally excluded from Git |
| `ai-playbook/` | Separate AI Playbook application and deployment utilities |
| `scripts/` | DOCX/PPTX generation scripts |
| `gcps-gcr-hk-partners.service` | Current production systemd service example |
| `Caddyfile` | Current reverse-proxy host examples |
| `deploy-gcps-full.ps1` | Windows-to-Ubuntu deployment helper for the current VM |

The repository root also contains the earlier Microsoft Work Summary site. Its Node entry point is `server.js`, and it listens on port `8080` by default.

## Requirements

For local development:

- Node.js 20 LTS or newer
- npm
- MySQL 8.0 or newer
- A Microsoft Entra app registration

For production:

- Ubuntu 22.04 LTS or 24.04 LTS VM
- A DNS name whose A record points to the VM public IP
- Inbound TCP ports `22`, `80`, and `443`
- At least 2 GB RAM recommended

## Environment Variables

Copy the template and edit the new file:

```bash
cd gcps-gcr-hk-partners
cp .env.example .env
chmod 600 .env
```

Required values:

| Variable | Description |
| --- | --- |
| `PORT` | Internal Express port; production uses `8093` |
| `AZURE_CLIENT_ID` | Entra application (client) ID |
| `AZURE_TENANT_ID` | Tenant ID, or `common` for the configured multi-tenant flow |
| `AZURE_REDIRECT_URI` | Public HTTPS portal URL ending in `/` |
| `SUPERADMIN_EMAILS` | Comma-separated superadmin email addresses |
| `MYSQL_HOST` | MySQL host, normally `127.0.0.1` |
| `MYSQL_PORT` | MySQL port, normally `3306` |
| `MYSQL_USER` | Dedicated portal database user |
| `MYSQL_PASSWORD` | Strong database password |
| `MYSQL_DATABASE` | Portal database name |

Optional Azure OpenAI values for PDF-assisted resource descriptions:

```dotenv
AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com
AZURE_OPENAI_DEPLOYMENT=<deployment-name>
AZURE_OPENAI_API_KEY=<secret>
AZURE_OPENAI_API_VERSION=2024-10-21
```

Never commit `.env`. It is ignored by Git.

## Local Development

Create the MySQL database and user first. Adjust the password before running this SQL:

```sql
CREATE DATABASE gcps_partners CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'gcps_portal'@'127.0.0.1' IDENTIFIED BY 'replace-with-a-strong-password';
GRANT ALL PRIVILEGES ON gcps_partners.* TO 'gcps_portal'@'127.0.0.1';
FLUSH PRIVILEGES;
```

Then run the portal:

```bash
cd gcps-gcr-hk-partners
cp .env.example .env
# Edit .env before continuing.
npm ci
npm start
```

Open `http://localhost:8093`. The application creates and upgrades its required MySQL tables automatically during startup.

## Entra App Registration

1. In Microsoft Entra admin center, create an app registration.
2. Add the production URL as a Single-page application redirect URI:

	 `https://<your-domain>/`

3. Add local redirect URI `http://localhost:8093/` when local Entra testing is required.
4. Enable ID tokens under Authentication.
5. Keep the standard delegated scopes `openid`, `profile`, and `email` available.
6. Put the application ID, tenant ID, and exact redirect URI in `.env`.

The redirect URI in Entra and `AZURE_REDIRECT_URI` must match exactly, including scheme, host, port, and trailing slash.

## Fresh Ubuntu VM Deployment

The following procedure starts from a new Ubuntu 22.04/24.04 VM. Run it as a normal sudo-enabled user.

### 1. Prepare DNS And Firewall

Create a DNS A record pointing your hostname to the VM public IP. In the cloud network security group, allow inbound TCP `22`, `80`, and `443`.

On the VM:

```bash
sudo apt update
sudo apt upgrade -y
sudo apt install -y git curl ca-certificates gnupg openssl ufw mysql-server

sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
```

Do not expose port `3306` or `8093` publicly. MySQL and Express should remain bound behind the VM firewall and Caddy.

### 2. Install Node.js 20 LTS

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node --version
npm --version
```

### 3. Install Caddy

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
	| sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
	| sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

### 4. Create The MySQL Database

Generate a strong password and keep it outside Git:

```bash
DB_PASSWORD="$(openssl rand -base64 32 | tr -d '\n')"
echo "Store this database password securely: $DB_PASSWORD"
```

Create the database and a local-only user:

```bash
sudo mysql <<SQL
CREATE DATABASE IF NOT EXISTS gcps_partners
	CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'gcps_portal'@'127.0.0.1'
	IDENTIFIED BY '${DB_PASSWORD}';
ALTER USER 'gcps_portal'@'127.0.0.1'
	IDENTIFIED BY '${DB_PASSWORD}';
GRANT ALL PRIVILEGES ON gcps_partners.*
	TO 'gcps_portal'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
```

### 5. Clone And Install The Application

For a public repository:

```bash
sudo mkdir -p /var/www
sudo chown "$USER":"$USER" /var/www
git clone https://github.com/chenxideng/microsoft-work-summary-site.git \
	/var/www/microsoft-work-summary-site
cd /var/www/microsoft-work-summary-site/gcps-gcr-hk-partners
npm ci --omit=dev
cp .env.example .env
chmod 600 .env
```

For a private repository, configure an SSH deploy key first and clone with the repository SSH URL.

Edit `.env`:

```bash
nano /var/www/microsoft-work-summary-site/gcps-gcr-hk-partners/.env
```

Use the database password created above and your Entra values. Example:

```dotenv
PORT=8093
AZURE_CLIENT_ID=<application-client-id>
AZURE_TENANT_ID=<tenant-id-or-common>
AZURE_REDIRECT_URI=https://<your-domain>/
SUPERADMIN_EMAILS=<admin@example.com>
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=gcps_portal
MYSQL_PASSWORD=<database-password>
MYSQL_DATABASE=gcps_partners
```

### 6. Create The systemd Service

The service must run as the user that owns the application and its runtime upload directories:

```bash
APP_USER="$USER"
APP_DIR=/var/www/microsoft-work-summary-site/gcps-gcr-hk-partners

sudo tee /etc/systemd/system/gcps-gcr-hk-partners.service >/dev/null <<EOF
[Unit]
Description=GCPS GCR HK Partners Portal
After=network-online.target mysql.service
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now gcps-gcr-hk-partners.service
sudo systemctl status gcps-gcr-hk-partners.service --no-pager
```

The first startup can take a few seconds while database migrations run. Inspect failures with:

```bash
sudo journalctl -u gcps-gcr-hk-partners.service -n 200 --no-pager
```

### 7. Configure Caddy And HTTPS

Replace `<your-domain>` with the DNS hostname; do not include `https://`:

```bash
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
<your-domain> {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8093
}
EOF

sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl enable caddy
```

Caddy obtains and renews the TLS certificate automatically after DNS resolves and ports `80`/`443` are reachable.

### 8. Verify The Deployment

```bash
curl -fsS http://127.0.0.1:8093/healthz
curl -fsS https://<your-domain>/healthz
sudo systemctl is-active gcps-gcr-hk-partners.service
sudo systemctl is-active caddy
```

Expected health response:

```json
{"status":"ok","database":"connected"}
```

Then open `https://<your-domain>/login`, sign in, register a user, and confirm that a configured superadmin can approve the account.

## Updating An Existing VM

```bash
cd /var/www/microsoft-work-summary-site
git pull --ff-only
cd gcps-gcr-hk-partners
npm ci --omit=dev
sudo systemctl restart gcps-gcr-hk-partners.service
curl -fsS http://127.0.0.1:8093/healthz
```

If `.env`, the systemd unit, or Caddy changed, update those files separately and reload the relevant service.

## Backup And Restore

Git contains application source and non-sensitive static assets. It does not contain production database records or user uploads.

Back up MySQL:

```bash
mysqldump -u gcps_portal -p -h 127.0.0.1 \
	--single-transaction gcps_partners | gzip \
	> "gcps_partners_$(date +%F_%H%M).sql.gz"
```

Back up runtime files:

```bash
sudo tar -czf "gcps_runtime_$(date +%F_%H%M).tar.gz" \
	-C /var/www/microsoft-work-summary-site/gcps-gcr-hk-partners data
```

Store backups outside the VM. Restoring source code from Git alone does not restore user accounts, approvals, reports, or uploaded files.

## Security Notes

- Never commit `.env`, database dumps, deployment credentials, private keys, or access tokens.
- Keep MySQL on localhost and do not open port `3306` publicly.
- Use an SSH key for VM access and disable password SSH after validating key access.
- Restrict `SUPERADMIN_EMAILS` to required administrators.
- Keep Ubuntu, Node.js dependencies, MySQL, and Caddy patched.
- Review `journalctl`, Caddy logs, and portal access events regularly.
- Production runtime data under `gcps-gcr-hk-partners/data/` must be backed up separately.

## Troubleshooting

Service does not start:

```bash
sudo journalctl -u gcps-gcr-hk-partners.service -n 200 --no-pager
```

Database connection fails:

```bash
mysql -u gcps_portal -p -h 127.0.0.1 gcps_partners
```

HTTPS certificate is not issued:

```bash
dig +short <your-domain>
sudo journalctl -u caddy -n 200 --no-pager
sudo caddy validate --config /etc/caddy/Caddyfile
```

Entra login redirects incorrectly:

- Compare the browser URL, Entra redirect URI, and `AZURE_REDIRECT_URI` character by character.
- Confirm ID tokens are enabled.
- Confirm the app registration supports the intended tenant audience.

## Current Windows Deployment Helper

The repository includes a PowerShell helper for the current VM:

```powershell
.\deploy-gcps-full.ps1 -Password (Read-Host "VM password" -AsSecureString)
```

It uploads `gcps-gcr-hk-partners/`, installs production dependencies, configures the current systemd service, updates Caddy, and verifies `/healthz`. For a new VM or a different Linux username/path, use the manual Ubuntu procedure above or update the script parameters and service unit first.
