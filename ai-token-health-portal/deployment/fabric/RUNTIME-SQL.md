---
title: Runtime Fabric SQL Identity
description: Configure a least-privilege runtime identity separately from deployment administrator tokens
ms.date: 2026-12-03
---

## Deployment and runtime identities

The compiled `--fabric-postprovision` command uses short-lived **deployment
admin** tokens supplied only through stdin. `database: "connected"` proves that
admin SQL connection/schema step, **not** runtime certificate/managed-identity
readiness. The command does not install runtime credentials, grant permissions,
enable tenant settings, start the web service, or seed usage/business data.

## Scoped administrator prerequisites

Resolve identity authorization before configuring the VM. Keep these
identifiers distinct:

| Identifier | Use |
| --- | --- |
| Fabric authentication tenant ID | Directory issuing the runtime SQL credential |
| Application/client ID | Select the approved workload app; SQL service-principal SID |
| Enterprise service-principal object ID | Grant the exact Fabric SQL item permission |
| Application registration object ID | Manage only the approved app's public certificate in its home directory |
| Application/data tenant ID | Owner scope of platform records; not automatically the SQL authentication directory |

A declared API permission is not effective tenant consent. If an official
user authorization flow reports `Need admin approval`, stop that flow until
an authorized administrator approves the intended application and user.
Changing client IDs, borrowing first-party app credentials, using a different
user's token, or adding credentials to a Fabric workspace-managed identity is
not an approved remedy. The shipped v1.5.6 runtime connector does not use a
browser user session or administrator CLI cache as its background identity.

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

Run the check-only command in the main guide after these grants are in
effect. Require the actual service identity to authenticate, select the exact
database, and return all 13 required permissions. A fixture test, successful
administrator connection, package checksum, configured environment value or
resource-creation result does not pass this gate.

## Optional configuration-store permissions

The updated post-provision command also initializes the empty tables from
[business-configuration.sql](./business-configuration.sql).
It does not insert a template, migrate credentials or enable the feature.
To opt in, set `@GrantBusinessConfiguration = 1` in the reviewed
[runtime-grants.sql](./runtime-grants.sql) template. This adds exactly:

| Object | Runtime permissions |
| --- | --- |
| `dbo.business_configuration` | SELECT, INSERT, UPDATE |
| `dbo.business_configuration_audit` | SELECT, INSERT |

Use `Connect-FabricRuntime.ps1 -EnableBusinessConfiguration` for both
check-only and explicit `-Apply`. All **18** object permissions must pass
under the actual service identity. Legacy schemaVersion 1 runtime input
retains the original 13-permission contract; schemaVersion 2 additionally
requires explicit boolean `enableConfiguration`. Neither mode uses tokens
supplied by the operator.

The helper sets protected `FABRIC_BUSINESS_CONFIG_ENABLED=true` only after
the explicit check. Follow the
[direct configuration procedure](./README.md#direct-business-configuration)
for local role permissions, tenant sharing, reviewed first save and revision
conflicts. Configuration/audit live in Fabric SQL, not local/browser storage.
This does not replace native billing/telemetry, seed missing usage or archive
configuration history through the existing analysis Notebook.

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

Use the combined PEM path with the check-only/explicit activation command in
the main deployment guide. Renew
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

`Connect-FabricRuntime.ps1 -Apply` sets
`FABRIC_RUNTIME_VERIFY_ON_START=true`. On every service start, the VM performs
an actual SQL connection and required table-permission check under the
service identity. A failure is logged with a safe error code and reported as
unavailable, not `connected`.

The separate usage reader now supports explicit
`FABRIC_SQL_AUTH_MODE=certificate|managed-identity`,
`FABRIC_SQL_AUTH_TENANT_ID`, `FABRIC_SQL_CLIENT_ID` and
`FABRIC_SQL_CERTIFICATE_PATH`, alongside `FABRIC_SQL_SERVER` and
`FABRIC_SQL_DATABASE`. `-EnableUsage` sets these only after the actual view
contract passes. These explicit modes never fall back to a developer account
or unrelated `AZURE_*` configuration. Legacy installations without
`FABRIC_SQL_AUTH_MODE` retain their existing SDK credential behavior; that
legacy path is not selected by the new runtime installer.
Do not expose a deployment user's protected CLI directory/cache to the service.

Protect the PEM directory and grant only the service the necessary read access.
Validate runtime SQL separately with actual scoped operations; a connected
control-plane SQLite health field or successful admin schema command is not
proof that the runtime Fabric identity works.

## Verify the runtime, not the deployment administrator

After setting the exact service environment in the main deployment guide,
require a real Fabric SQL connection under the **installed service identity**.
The website's `/ai-finops/healthz` fields `fabricRuntime.status` and
`alerts.database` must become `connected`; `controlPlane.database` describes the separate local SQLite
store and is not acceptable evidence.

Sign in through the actual Azure Live browser flow with the authorized
application tenant. On a specifically approved test resource, create a clearly
labelled test alert, reload to read it, edit it, disable it, and delete it.
Confirm another portal role/owner cannot read or edit that private policy.
Keep the alert audit trail. Do not use a production workload for writes merely
to pass QA, send real notifications without approval, or call a missing
storage configuration a passed database test.

Policy saves are direct SQL transactions, not snapshot publication. The
v1.5.6 save path reads the exact tenant/owner/ID policy back before commit and
verifies its full JSON, version and enabled flag with the requested change.
It returns the SQL-read document only after policy and audit commit together.
Test changed threshold, schedule/timezone and cooldown after a fresh reload,
and require a stale edit to fail with HTTP 409 without creating an audit
record. No local/browser fallback is permitted. Network/DNS success alone
cannot satisfy the separate Microsoft Entra identity and SQL grants.

The installation preflight is read-only and verifies authentication,
encryption, target database and exact permissions; it does not claim alert
CRUD, business ingestion or continuous monitoring has passed.
An unavailable identity fails before configuration activation. An unavailable
usage view fails only when you explicitly request `-EnableUsage`; it is never
replaced with Demo or an empty fabricated view.

Background Azure Monitor evaluation has its own identity and Azure RBAC
requirements. A SQL connection does not authorize monitoring another tenant.
Leave `ALERT_MONITOR_ENABLED=false` until those scopes and their real
background evaluations have been approved and tested.

## Official references

* [Grant delegated consent for one user using an authorized administrator](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-consent-single-user)
* [Fabric SQL authentication, item Read, SP tenant setting and client-ID SID](https://learn.microsoft.com/en-us/fabric/database/sql/authentication)
* [Azure Identity JavaScript ClientCertificateCredential PEM format](https://learn.microsoft.com/en-us/javascript/api/@azure/identity/clientcertificatecredential?view=azure-node-latest)
* [Trusted Fabric SQL Database metadata API](https://learn.microsoft.com/en-us/rest/api/fabric/sqldatabase/items/get-sql-database)
