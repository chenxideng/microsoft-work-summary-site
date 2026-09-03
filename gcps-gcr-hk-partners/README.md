# GCPS GCR HK Partners Site

This site provides:

- Microsoft Entra ID (Azure AD) sign-in
- Registration with required partner channel selection
- MySQL-backed registration storage
- Authenticated Microsoft IQ Platform home page
- OnePlaybook-style login visual language (font, color gradient, card style)

## Access Flow

1. The user signs in with Microsoft Entra ID.
2. The server validates the Microsoft identity token.
3. The portal checks MySQL for the user's partner registration and approval status.
4. An unregistered user is sent to `/register` to select a partner organization.
5. New registrations remain pending until a superadmin approves them.
6. Active users can access only the partner organization stored on their server-side account.
7. Superadmins can review all ten partner tenants, manage users, and inspect access history from `/home#admin`.

## Partner Options

- Synnex HK
- TD-Synnex
- Lenovo
- Superhub
- HKT
- Xenus
- Leading Edge
- Eastech
- Multisoft
- ACW

## Local Run

1. Copy `.env.example` to `.env`
2. Fill Azure and MySQL settings:
   - `AZURE_CLIENT_ID`
   - `AZURE_TENANT_ID`
   - `AZURE_REDIRECT_URI`
  - `SUPERADMIN_EMAILS` (comma-separated administrator email addresses)
  - `MYSQL_HOST`
  - `MYSQL_PORT`
  - `MYSQL_USER`
  - `MYSQL_PASSWORD`
  - `MYSQL_DATABASE`
3. Install and run:

```powershell
npm install
npm start
```

Open: http://localhost:8093

## One-Click VM Deploy

From repository root:

```powershell
.\deploy-gcps-full.ps1 -Password (Read-Host "VM password" -AsSecureString)
```

This script will:

- Upload site files and `.env`
- Install npm dependencies
- Restart `gcps-gcr-hk-partners.service`
- Ensure Caddy has host `gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com`
- Validate and reload Caddy

## Azure App Registration Notes

Use Microsoft Entra admin center and create a Web/SPA app registration:

- Redirect URI (Web or SPA):
  - `https://gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com/`
  - `https://gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com/login`
  - `https://gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com/register`

Note:
- The dedicated Azure Public IP DNS host is `gcps-gcr-hkpartners-charlesdeng.eastasia.cloudapp.azure.com`.
- ID tokens: enabled
- API permissions:
  - `openid`
  - `profile`
  - `email`
