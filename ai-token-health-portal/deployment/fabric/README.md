---
title: Fabric Deployment for AI Consumption Control Tower
description: Repeatable deployment on an explicitly selected existing capacity, with separate deployment and runtime identities
ms.date: 2026-11-30
---

## Scope

Terraform creates a dedicated workspace, a writable SQL Database and a
Lakehouse on an existing active Fabric capacity. It does not buy, resume,
resize or delete that capacity. The compiled post-provision command initializes
the SQL schema and creates the analysis notebook.

An existing active Trial was verified with Microsoft Fabric provider 1.15.1.
This does not create or renew a Trial, grant tenant permissions, or guarantee
that another account can create workspaces. An HTTP
`FeatureNotAvailable` or permission error is a deployment blocker, not a reason
to skip validation or switch to paid capacity.

## Prerequisites

* A licensed Fabric account with permission to create a workspace and its items
* An explicitly selected active capacity ID that the account can use
* PowerShell 7, Azure CLI, Terraform 1.11 or newer and OpenSSH on the deployment workstation
* The verified Control Tower v1.5.3-or-newer installer deployed on the VM
* A verified SSH host key, a protected SSH private key and noninteractive sudo for setup commands
* VM outbound HTTPS for Fabric and Microsoft Entra, and TCP 1433 for the SQL endpoint

Authenticate in the intended Fabric tenant, completing any required MFA.
Do not use a personal Azure account as a substitute for a licensed work account:

```powershell
az login --tenant <fabric-tenant-id> --allow-no-subscriptions
az account list --query "[?tenantId=='<fabric-tenant-id>'].{id:id,name:name,tenant:tenantId}" -o table
```

Select the account ID returned by Azure CLI. A tenant-level account without an
Azure subscription is valid. The script checks its tenant, selects it only
during deployment, and restores the preceding account unless another process
has made a newer selection. Other concurrent Azure CLI tasks should specify
their subscription explicitly.

Use a new dedicated workspace name. Do not target a production workspace or
discard its Terraform state. If an administrator has already created the
approved dedicated workspace, import its explicit ID and any existing items
into the intended state before planning. The script does not adopt a workspace
by guessing its name.

## Deploy

Extract the company ZIP into a private directory and complete the VM
installation first. Verify the installed executable's version:

```bash
sudo /var/www/ai-token-health-portal/current/control-tower --version
```

From this folder on the deployment workstation, run:

```powershell
.\Deploy-Fabric.ps1 `
  -AzureCliAccountId <fabric-cli-account-id> `
  -TenantId <fabric-authentication-tenant-id> `
  -CapacityId <existing-active-capacity-id> `
  -WorkspaceName <unique-dedicated-workspace-name> `
  -ApplicationTenantId <authorized-azure-application-tenant-id> `
  -SshHost <full-vm-dns-name> `
  -SshUser <vm-administrator> `
  -SshKeyPath <protected-private-key-path> `
  -SshKnownHostsPath <verified-known-hosts-path>
```

The Fabric authentication tenant and the application/customer tenant can differ.
The former authenticates the SQL connection; the latter scopes application
records. Do not replace one with the other.

The script initializes the pinned provider, validates the configuration,
inspects the plan and refuses destructive resource changes. It passes short-lived
deployment tokens to the installed command through SSH stdin only. Tokens,
passwords, certificates and login caches are not written into Terraform files,
the release archive or persistent service configuration.

Use `-WhatIf` to inspect without applying. Use `-InfrastructureOnly` only when
you intentionally want platform resources without schema or runtime setup.
That mode explicitly reports that the schema and runtime are not ready.

## Configure the runtime identity

Deployment-user tokens are not unattended service credentials. Use an approved
dedicated runtime identity with only the required database permissions.

* A VM managed identity is suitable only when its tenant and supported authentication path match the Fabric SQL tenant
* A VM identity from another tenant does not automatically gain Fabric access
* For cross-tenant deployments, use an approved application/service principal in the Fabric authentication tenant with the supported certificate flow
* Keep certificate private keys outside the ZIP and Git, readable only by the intended service identity
* Never deploy the administrator's Azure CLI login cache or store an administrator token as a runtime credential

Follow the certificate and permission procedure in
[RUNTIME-SQL.md](./RUNTIME-SQL.md). Use
[runtime-grants.sql](./runtime-grants.sql) for the guarded application/client-ID
SID and object-level grants. The runtime receives only:

| Table | Runtime permissions |
| --- | --- |
| `dbo.alert_rules` | SELECT, INSERT, UPDATE, DELETE |
| `dbo.alert_events` | SELECT, INSERT |
| `dbo.alert_observations` | SELECT, INSERT, UPDATE, DELETE |
| `dbo.alert_evaluations` | SELECT, INSERT, DELETE |

SQL permissions alone cannot grant CONNECT. Grant the runtime identity
**Read on the SQL Database item** using its enterprise service-principal
object ID. The approved service-principal group must already be permitted by
the tenant setting. Do not grant workspace Contributor/Admin to bypass this
prerequisite.

For the SQL contained user, use the application's **client ID**, converted to
`binary(16)`, with `TYPE=E`. That ID is not the enterprise service-principal
object ID used for Fabric item permissions.

The certificate flow requires an unencrypted combined PEM containing the
public certificate and matching private key. Keep it outside the release,
for example in a root-owned directory readable only by `aict-service`.
Do not upload the private key to Entra; upload only its public certificate.
Use an approved application in the **Fabric authentication tenant**.

Edit the existing protected service environment without replacing unrelated
settings:

```bash
sudoedit /etc/ai-consumption-control-tower.env
```

Set these values, using the approved identity and protected PEM path:

```dotenv
ALERT_SQL_SERVER=<bare-hostname-from-deployment-output>
ALERT_SQL_DATABASE=<database-from-deployment-output>
ALERT_TENANT_ID=<application-data-scope-tenant-id>
ALERT_SQL_AUTH_TENANT_ID=<fabric-authentication-tenant-id>
ALERT_SQL_CLIENT_ID=<approved-runtime-application-client-id>
ALERT_SQL_CERTIFICATE_PATH=<service-readable-combined-pem-path>
```

The installed systemd service already sets `NODE_ENV=production`. Without
certificate configuration, production selects managed identity; that is not
a cross-tenant credential fallback. The current certificate flow has no
certificate-password option.

Restart only this service after validating the environment and permissions:

```bash
sudo systemctl restart ai-consumption-control-tower.service
sudo systemctl is-active ai-consumption-control-tower.service
```

Use the non-secret SQL server and database in `.state/deployment.json`.
The server is normalized to a bare hostname; TCP port 1433 is separate.
A website HTTPS certificate managed by Caddy is not an Entra application
identity certificate.

Initialize or grant runtime permissions using an authorized database identity.
Do not grant tenant-wide administrator roles to make a deployment error
disappear. Enable background evaluation only after its runtime identity and
authorized Azure scopes have been verified.

## Verify

* Repeat the same Terraform plan and require no changes
* Confirm the new workspace uses the explicitly selected capacity
* Confirm the installed post-provision result reports the actual SQL database as connected
* Confirm the schema exists and the intended runtime identity can perform its required operations
* Run the created analysis notebook and require a completed job before claiming execution works
* Verify public HTTPS, service health, authentication and owner/tenant isolation

SQL schema creation and OneLake replica readiness are separate stages.
New tables can exist in SQL before their Delta logs appear in OneLake.
The analysis notebook must wait for every required source table before writing
history. If its bounded readiness wait expires, keep the reported missing-table
error and inspect mirroring status before retrying. Do not insert fabricated
usage or suppress a missing replica to make verification appear successful.

A Demo health response, a successful resource creation or a fixture-token test
does not establish real Azure web sign-in, runtime database connectivity,
ingestion or notebook execution. Keep those verification results separate.

## Troubleshooting

| Error | Required action |
| --- | --- |
| `AADSTS50020` | Select the licensed work-account profile in the actual Fabric tenant; do not use the default personal profile |
| Workspace creation is not enabled | Ask the tenant administrator to authorize the relevant group or precreate an approved dedicated workspace |
| Capacity inactive or unavailable | Confirm the approved capacity and its entitlement; do not purchase another capacity automatically |
| SQL connection or certificate failure | Verify the exact endpoint, TCP 1433, authentication tenant and approved runtime identity |
| Unsupported compiled setup command | Install the verified v1.5.3-or-newer package first |
| Existing workspace outside state | Restore its original state or explicitly import the approved resource IDs; do not create a duplicate |
| `ServiceTreeValueMissing` during application registration | Obtain the approved `ServiceManagementReference` from your tenant's service owner or use an approved existing runtime application; do not invent an association or disable governance |

Keep errors and command exit codes. Never treat missing or stale data as a
healthy result.

## Cleanup and backup

Keep Terraform state private and out of Git and installer archives. Preserve
the application database and its matching installation key when backing up or
moving a VM; a restored identity is not a new offline license.

For an explicitly disposable QA workspace, inspect `terraform plan -destroy`
before `terraform destroy`. This deletes the managed workspace and items,
including their data, but does not delete the existing capacity. Never run it
against production state.

Delete the disposable Azure VM's dedicated resource group separately and
verify that its VM, disk, public IP and network resources are absent. Do not
delete or pause the existing Trial capacity or the live workspace.
