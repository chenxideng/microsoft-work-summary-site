---
title: Runtime Fabric SQL Identity
description: Configure a least-privilege runtime identity separately from deployment administrator tokens
ms.date: 2026-12-01
---

## Deployment and runtime identities

For v1.5.4 and newer, use the maintained
[runtime identity procedure](./fabric/RUNTIME-SQL.md) and
[check-only/explicit activation command](./fabric/README.md#configure-the-runtime-identity).
The installed helper tests the actual systemd service user, backs up only the
protected runtime configuration, and verifies SQL after restart.
This compatibility reference does not replace those setup commands.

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

`FABRIC_SQL_SERVER`/`FABRIC_SQL_DATABASE` configure the separate usage reader.
New runtime activation selects explicit
`FABRIC_SQL_AUTH_MODE=certificate|managed-identity` with the corresponding
`FABRIC_SQL_AUTH_TENANT_ID`, `FABRIC_SQL_CLIENT_ID` and
`FABRIC_SQL_CERTIFICATE_PATH`; these modes do not fall back to a developer
credential. Legacy installations without the explicit mode retain their
existing SDK behavior. Never expose a deployment user's CLI cache to the service.

Protect the PEM directory and grant only the service the necessary read access.
Validate runtime SQL separately with actual scoped operations; a connected
control-plane SQLite health field or successful admin schema command is not
proof that the runtime Fabric identity works.

## Official references

* [Fabric SQL authentication, item Read, SP tenant setting and client-ID SID](https://learn.microsoft.com/en-us/fabric/database/sql/authentication)
* [Azure Identity JavaScript ClientCertificateCredential PEM format](https://learn.microsoft.com/en-us/javascript/api/@azure/identity/clientcertificatecredential?view=azure-node-latest)
* [Trusted Fabric SQL Database metadata API](https://learn.microsoft.com/en-us/rest/api/fabric/sqldatabase/items/get-sql-database)
