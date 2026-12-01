---
title: Runtime Fabric SQL Identity
description: Configure a least-privilege runtime identity separately from deployment administrator tokens
ms.date: 2026-12-01
---

## Deployment and runtime identities

The compiled `--fabric-postprovision` command uses short-lived **deployment
admin** tokens supplied only through stdin. `database: "connected"` proves that
admin SQL connection/schema step, **not** runtime certificate/managed-identity
readiness. The command does not install runtime credentials, grant permissions,
enable tenant settings, start the web service, or seed usage/business data.

## Scoped administrator prerequisites

Before deployment, the approved administrator needs read access to the exact
workspace/capacity/SQL Database/Lakehouse, permission to create the analysis
Notebook in that workspace, and SQL DDL privileges in the exact database.
Running the Notebook additionally requires its scoped execution permission.
No command purchases capacity, reassigns workspaces, enables global tenant
settings or grants global consent/RBAC.

Confirm the approved workload application's client ID with its service owner.
A matching display name is not proof: Fabric's managed workspace application
can have the same name and the description
`An identity representing a Fabric Workspace.` Do not add VM certificates to
that application or copy its Service Management Reference. It belongs to
Fabric's managed workspace-identity lifecycle, not this VM service.

For the runtime service principal, an authorized Fabric administrator must
ensure **Service principals can use Fabric APIs** is already enabled for the
approved SP security group, and grant **Read on the SQL Database item** to the
runtime **enterprise service-principal object ID**. Do not give runtime
workspace Contributor/Admin or ReadData/WriteData merely to establish a
connection. Apply only the SQL object permissions below.

The Fabric permission principal ID is the **enterprise-SP object ID**.
The contained SQL user's SID is the **application/client ID converted to
binary(16), TYPE=E**. Neither is the tenant ID, and the application registration
object ID is not a substitute. `runtime-grants.sql` is an optional **manual**
admin template with explicit placeholders, database/SID guards, and no
directory lookup or tenant-setting change. It is never invoked by the CLI.

## Exact current alert-store objects

The unchanged `fabric/alerts.sql` creates these four tables and indexes, with
no seed rows:

| Object | Runtime permissions used by current code |
| --- | --- |
| `dbo.alert_rules` | SELECT, INSERT, UPDATE, DELETE |
| `dbo.alert_events` | SELECT, INSERT (append-only audit) |
| `dbo.alert_observations` | SELECT, INSERT, UPDATE, DELETE |
| `dbo.alert_evaluations` | SELECT, INSERT, DELETE |

No blanket `db_owner`, `db_datareader`, `db_datawriter`, or schema-wide grants.
The separate usage reader needs `dbo.ai_usage_daily`; this alert schema does
not create that view or invent ingestion data.

## Prepare the approved application's certificate

Skip this section when an approved matching-tenant VM managed identity is
already configured and its exact SQL access has been tested. For the
certificate path, the application owner must first approve the specific
**Fabric authentication-tenant** workload app. Never reuse administrator
tokens, an unrelated application's credentials or a Fabric workspace identity.

On the installed VM, run this Bash block. It creates a new 90-day certificate
and combined PEM, refuses to overwrite an existing identity, and leaves the
private key outside the release. Save transferred scripts with Linux LF line
endings. No private certificate content is printed.

```bash
sudo bash -c '
set -euo pipefail
directory=/etc/ai-consumption-control-tower-runtime
install -d -o root -g aict-service -m 750 "$directory"
for name in cert.pem key.pem runtime.pem; do
  if [[ -e "$directory/$name" || -L "$directory/$name" ]]; then
    printf "Existing runtime identity file: %s\n" "$name" >&2
    exit 1
  fi
done
umask 077
openssl genrsa -out "$directory/key.pem" 2048
openssl req -new -x509 -sha256 -days 90 \
  -key "$directory/key.pem" -out "$directory/cert.pem" \
  -subj /CN=AI-Consumption-Control-Tower-Runtime
cat "$directory/cert.pem" "$directory/key.pem" > "$directory/runtime.pem"
chown root:aict-service "$directory/cert.pem" "$directory/runtime.pem"
chmod 640 "$directory/cert.pem" "$directory/runtime.pem"
rm -- "$directory/key.pem"
'
sudo -u aict-service test -r /etc/ai-consumption-control-tower-runtime/runtime.pem
```

In the approved application's Entra **Certificates & secrets > Certificates**,
append only the public `cert.pem`. Obtain it through your verified SSH session
with `sudo cat /etc/ai-consumption-control-tower-runtime/cert.pem`.
Never upload/copy `runtime.pem`, reset existing credentials, create a client
secret, or grant tenant-wide administrator consent. If you cannot append the
public certificate, the application owner must perform that scoped step.

In Fabric, the workspace/item administrator then grants **Read on the exact
SQL Database item** to the application's enterprise-SP object ID. The tenant
administrator must already permit that service principal's approved group.
In an authorized SQL query window connected to the deployment's exact
database, replace the three placeholders at the start of
`runtime-grants.sql`, inspect it, and run it. Do not run that SQL against
`master`, a different database, or with the enterprise object ID as the SID.

Use the resulting combined PEM path below. Restart only the platform service
after completing certificate registration and both permission layers. Renew
and append the next public certificate before expiry; retain previous valid
credentials until the replacement has been verified.

## Exact runtime environment keys

Use the service's protected configuration, not an admin token or CLI cache:

* `ALERT_SQL_SERVER`: **bare** trusted hostname. Normalize only a standard
  `,1433` suffix from Fabric metadata before configuring it. Standard
  `*.database.fabric.microsoft.com` and observed
  `*.msit-database.fabric.microsoft.com` endpoints are supported.
* `ALERT_SQL_DATABASE`: exact logical SQL database name from trusted metadata,
  distinct from the Fabric SQL item UUID.
* `ALERT_TENANT_ID`: application/user data-scope tenant.
* `ALERT_SQL_AUTH_TENANT_ID`: runtime SQL identity's authentication tenant.
  Existing callers fall back to `ALERT_TENANT_ID`; explicitly configure the
  correct authentication tenant for a new deployment.
* `ALERT_SQL_CLIENT_ID`: runtime application's client ID; optionally selects a
  user-assigned managed identity when no certificate is configured.
* `ALERT_SQL_CERTIFICATE_PATH`: service-readable protected **unencrypted PEM**
  containing the public certificate and matching private key. Upload/register
  only its public certificate on the approved Entra application. Never ship
  the private PEM in an installer, source bundle, Terraform state or logs.
  Current code passes no certificate-password option.
* `NODE_ENV=production`: without a certificate, current alert code selects
  managed identity (system-assigned when no client ID is supplied), not
  development credential fallback. SQL port is fixed at **1433**; no
  `ALERT_SQL_PORT` environment key is read.

Monitoring uses separate `ALERT_MONITOR_CLIENT_ID` and
`ALERT_MONITOR_CERTIFICATE_PATH`, with `ALERT_TENANT_ID`; SQL auth-tenant
override does not change monitor authentication.

`FABRIC_SQL_SERVER`/`FABRIC_SQL_DATABASE` configure the separate usage reader,
which uses `DefaultAzureCredential`. Supply its explicit runtime managed
identity or standard SDK certificate configuration (`AZURE_TENANT_ID`,
`AZURE_CLIENT_ID`, `AZURE_CLIENT_CERTIFICATE_PATH`). Do not expose a deployment
user's protected Azure CLI directory/cache to the service.

Protect the PEM directory and grant only the service the necessary read access.
Validate runtime SQL separately with actual scoped operations; a connected
control-plane SQLite health field or successful admin schema command is not
proof that the runtime Fabric identity works.

## Verify the runtime, not the deployment administrator

After setting the exact service environment in the main deployment guide,
require a real Fabric SQL connection under the **installed service identity**.
The website's `/ai-finops/healthz` field `alerts.database` must become
`connected`; `controlPlane.database` describes the separate local SQLite
store and is not acceptable evidence.

Sign in through the actual Azure Live browser flow with the authorized
application tenant. On a specifically approved test resource, create a clearly
labelled test alert, reload to read it, edit it, disable it, and delete it.
Confirm another portal role/owner cannot read or edit that private policy.
Keep the alert audit trail. Do not use a production workload for writes merely
to pass QA, send real notifications without approval, or call a missing
storage configuration a passed database test.

Background Azure Monitor evaluation has its own identity and Azure RBAC
requirements. A SQL connection does not authorize monitoring another tenant.
Leave `ALERT_MONITOR_ENABLED=false` until those scopes and their real
background evaluations have been approved and tested.

## Official references

* [Fabric SQL authentication, item Read, SP tenant setting and client-ID SID](https://learn.microsoft.com/en-us/fabric/database/sql/authentication)
* [Azure Identity JavaScript ClientCertificateCredential PEM format](https://learn.microsoft.com/en-us/javascript/api/@azure/identity/clientcertificatecredential?view=azure-node-latest)
* [Trusted Fabric SQL Database metadata API](https://learn.microsoft.com/en-us/rest/api/fabric/sqldatabase/items/get-sql-database)
