---
title: Fabric Deployment for AI Consumption Control Tower
description: Repeatable deployment on an explicitly selected existing capacity, with separate deployment and runtime identities
ms.date: 2026-12-03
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

Azure Live has a separate delegated sign-in configuration. Complete
[Azure Live web sign-in](#azure-live-web-sign-in) when you need real Azure
inventory and telemetry. Fabric deployment alone does not configure it.

## Required authorization before deployment

The package contains software and deployment tooling, not a preauthorized
Fabric identity. Before provisioning a VM for a complete connected deployment,
confirm all of these with the owners of the intended Fabric tenant and SQL item:

* An approved VM workload application in the Fabric authentication tenant, with permission to register its public certificate, or a supported matching-tenant VM managed identity
* The actual enterprise service-principal object ID and any required approved tenant service-principal group policy
* Read permission on the exact SQL Database item, plus the 13 alert permissions in [runtime-grants.sql](./runtime-grants.sql), or 18 object permissions when business configuration is explicitly enabled
* The protected VM-local certificate path when using certificate authentication, distinct from the website HTTPS certificate

If these are unavailable, the base website and administrator-run Fabric
provisioning can still be tested separately, but the complete connected
platform is **not ready**. Do not repeatedly create VMs/workspaces, copy an
administrator token, use an unrelated client ID, or reinterpret local SQLite
health as a way to resolve missing tenant authorization.

An application registration, a declared API permission, a screenshot of a
workspace, or a verbal approval does not establish an effective grant.
Microsoft's native `Need admin approval` response is a blocking authorization
result. An actually authorized tenant administrator must complete the
appropriate approval; normal user consent and deployment scripts cannot
override it. A user-delegated approval can be limited to a specific user
where policy permits. See Microsoft's
[single-user consent procedure](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-consent-single-user).
That procedure does not create an unattended VM credential or grant SQL
Database item/table access.

After approval, require the actual service-user connection check below.
A successful directory metadata query or permission declaration is not SQL
connection evidence.

## What this release includes

The v1.5.6 customer executable supports certificate and managed-identity
runtime checks through `Connect-FabricRuntime.ps1` and
`--fabric-runtime-check`, with optional direct business configuration.
Azure Live has its separate delegated ARM sign-in.
This release does **not** include an accepted user-delegated Fabric SQL
browser-session mode. Do not direct a customer to a `/fabric-connect/`
workflow that is not shipped in this package, or treat Azure Live ARM
authorization as a Fabric SQL token.

The retained release verification distinguishes:

| Evidence | Actual boundary |
| --- | --- |
| Cold VM installation, password rotation and online activation | Verified with the real Linux v1.5.4 executable |
| Trial workspace, SQL schema and completed Notebook deployment | Verified separately using an authorized deployment user; this is not a VM runtime credential |
| Missing-authorization rejection and failed-startup rollback | Tested on a disposable VM; rollback's positive preflight was explicitly a fixture |
| Positive 13-permission runtime unit tests | Fixtures; not proof of an approved production workload identity |
| Versioned business configuration and audit in real Fabric SQL | Verified in an isolated Installer QA database using an authorized workstation administrator, not an unattended VM credential |
| Production VM workload SQL, alert CRUD, ingestion and continuous monitoring | Not accepted without actual tenant authorization and their own real tests |

Installer manifest fields describe these verification boundaries. They never
promise that another tenant's identity, consent, data view or monitoring
permissions are already configured.

## Existing website data publication method

The existing public Demo is **not** a continuous VM SQL connection. An
authorized release maintainer reads the pre-existing public synthetic
`dbo.portal_demo_content` document from Fabric SQL on the administration
workstation, validates the document and content hash, and publishes
`demo-snapshot.json` with the website release. The customer installer includes
that same verified public snapshot.

The serving VM reads this local release artifact. Its provenance must keep
`mode: "fabric_published_snapshot"`, `synthetic: true` and
`runtimeConnection: false`. `publishedAt` is the snapshot publication time,
not the original data/scenario date and not evidence of fresh real usage.
Azure Live instead reads ARM, Azure Monitor and billing APIs directly under
the signed-in user's existing access; it does not read the public Demo from
Fabric SQL.

To repeat the existing release-maintainer flow from the application source
directory, explicitly select the existing authorized Fabric CLI profile:

```powershell
$env:FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID = '<authorized-fabric-cli-account-id>'
node publish-demo.js
if ($LASTEXITCODE -ne 0) { throw 'Fabric readback/publication failed. Do not deploy a replacement snapshot.' }
```

This avoids choosing the wrong personal/default CLI account and does not
change the global CLI selection. The configured Demo workspace/database
identifiers and publication format remain pinned by `demo-content.js`; this
is not an arbitrary SQL exporter. Use the existing authorized administrator
profile only on the workstation. Do not copy its cache, tokens or passwords
to the VM, installer or Git.

The command above has no `--seed` or `--upgrade-playbooks` flag: it reads the
existing public synthetic document without creating tables or modifying
Fabric data. If the source document is absent, invalid or unauthorized,
publication must fail rather than generate local substitutes or seed data.
Publish the verified artifact through the existing guarded website-release
process, preserve the original scenario date, and compare the live
`demoContent.contentHash` with the Fabric readback before claiming this
publication path passed.

This method can reproduce the website's public Demo, but cannot provide
interactive SQL alert writes, real private usage ingestion, background
evaluation, or an unattended workload credential. Those functions retain
the separate authorization and runtime acceptance gates below.

現網的公開示範資料走「工作站以已授權帳號讀取 Fabric → 驗證公開合成
資料及雜湊 → 發布快照 → VM 讀取快照」；不是 VM 常駐直連。
安裝包會帶同一份公開快照，因此可依此方式運行示範網站，但不會自動取得
客戶租戶的 SQL 權限。實際業務資料、告警寫入與背景監控不得當作此公開
快照流程的一部分；發布時間與原始示範日期也必須分開說明。

## What counts as a successful deployment

These are separate acceptance gates. Do not stop at resource creation or a
healthy Demo page.

| Gate | Required evidence |
| --- | --- |
| Installed website | Public HTTPS succeeds with a valid certificate; first password rotation and installation activation succeed |
| Fabric platform and analysis | `deployment.json` identifies the requested existing capacity and new items; `postprovision.json` reports schema initialization; `analysis.json` reports the actual job `Completed` |
| Unattended website storage | The service's approved runtime identity connects and performs its required scoped SQL operations; real alert creation/read/update/delete passes |
| Azure Live | Actual Microsoft browser sign-in and the signed-in user's authorized resource/metric reads succeed; no injected CLI token or Demo substitute |

`platformReady`, `initialized`, a submitted job, and an administrator SQL
connection do not establish the unattended-storage gate. A missing runtime
identity must be resolved before claiming that every platform function works.

For policy-write acceptance, create an explicitly approved test policy, change
its threshold, timezone/schedule and cooldown, then reload from SQL and confirm
those exact fields plus the new version. Save returns only after the actual
policy readback and audit write commit together. Pause/resume and deletion
also require the current version. A stale/conflicting edit must return
HTTP 409 without extra audit events or an overwrite. Verify another owner and
tenant cannot edit/read the policy. Do not equate administrator-only SQL
acceptance or fixture-authenticated API tests with the service's real identity.

## 繁體中文部署順序

完整連線部署的第一個前提，是先取得 Fabric 租戶核准的 VM 工作負載身分、
可用的憑證或同租戶管理身分，以及 SQL item Read／指定資料表權限。
若原生 Microsoft 登入顯示 `Need admin approval`，必須由有權限的租戶
管理員完成實際批准；修改程式、重複建立 VM、工作區截圖或聊天中的同意
不能取代授權。此安裝包不包含已驗收的使用者委派 Fabric SQL 瀏覽器模式。

1. 先完成 ZIP 根目錄 `install-guide.txt` 的 VM、HTTPS、首次改密碼及安裝啟用。
   網站 `/ai-finops/healthz` 回覆成功，不代表已接通 Fabric。
2. 在工作站準備 PowerShell 7、Azure CLI、Terraform 及 OpenSSH。
   所有 Fabric 命令在解壓後的 `fabric-deployment` 資料夾執行，不是在 Linux Bash。
   以有權建立工作區及項目的 Fabric 帳號登入，明確選擇現有啟用中的 Trial。
3. 依下方 [Deploy](#deploy) 命令填入自己的 ID、VM DNS、SSH 帳號、
   私鑰與已核對的主機公鑰檔。保留 `-RunAnalysis`，腳本才會明確執行
   Notebook 並等待真正 `Completed`；不會自動排程或填入假資料。
4. 檢查 `.state/deployment.json`、`.state/postprovision.json`、
   `.state/analysis.json`。再次執行完全相同的命令，Terraform 應無變更，
   Notebook 應沿用已記錄的 job 並重新查證，不是再次提交。
5. 依 [RUNTIME-SQL.md](./RUNTIME-SQL.md) 準備獨立的核准後臺身分、
   SQL item Read 及資料表權限，設定受保護的 VM 環境檔，再驗證實際告警操作。
   管理員登入成功、工作區身分、網站 HTTPS 憑證都不能取代 VM 的後臺憑證。
   先執行 `Connect-FabricRuntime.ps1` 唯讀檢查；必須實際回覆
   `database: connected` 及 `permissionsVerified: 13`，才可加 `-Apply`。
   沒有這個結果時，完整平台仍未連通，不能只因安裝成功而交付為全功能正常。
6. Azure Live 另依 [Azure Live web sign-in](#azure-live-web-sign-in)
   設定 Microsoft 應用與實際瀏覽器登入。最後核對網站、Fabric、
   權限邊界及資料；缺資料或被限流時不可宣稱消耗為零。

若等待逾時，不要刪除 Terraform state 或重建工作區。保留 job 記錄，
重跑相同 `-RunAnalysis` 命令續查。若 job 已失敗，先在 Fabric 查閱該 job
的錯誤，修正後只將 `.state/analysis.json` 改名保留，再明確執行新 job。
詳細處置見 [Analysis completion and retry](#analysis-completion-and-retry)。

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
  -SshKnownHostsPath <verified-known-hosts-path> `
  -RunAnalysis
```

The Fabric authentication tenant and the application/customer tenant can differ.
The former authenticates the SQL connection; the latter scopes application
records. Do not replace one with the other.

The script initializes the pinned provider, validates the configuration,
inspects the plan and refuses destructive resource changes. It passes short-lived
deployment tokens to the installed command through SSH stdin only. Tokens,
passwords, certificates and login caches are not written into Terraform files,
the release archive or persistent service configuration.

Keep the same private `-StateDirectory` for subsequent runs; its default is
`.state` in this folder. The script saves these non-secret receipts there:

| File | Meaning |
| --- | --- |
| `deployment.json` | Verified actual workspace, SQL Database, Lakehouse, capacity and normalized SQL endpoint |
| `postprovision.json` | Actual schema initialization result and Notebook ID |
| `analysis.json` | Actual submitted job ID and last verified job status, only when `-RunAnalysis` is requested |

`terraform.tfstate`, saved plans and provider caches also live in that directory.
Keep the complete directory private and backed up; do not put it in Git or
send it with the installer. Receipts never contain deployment access tokens.

Use `-WhatIf` to inspect without applying. Use `-InfrastructureOnly` only when
you intentionally want platform resources without schema or runtime setup.
That mode explicitly reports that the schema and runtime are not ready.
It cannot be combined with `-RunAnalysis`. Omitting `-RunAnalysis` initializes
the schema/Notebook but does not execute it or prove its completion.

### Analysis completion and retry

The explicit `-RunAnalysis` option submits one analysis run and polls its
actual status. The default completion budget is 1,800 seconds, excluding an
in-flight status request. `-AnalysisTimeoutSeconds` can explicitly set a
60-to-7,200-second budget when the approved Trial has a slower Spark start.
The deployment-user tokens are obtained afresh for each installed command,
remain on stdin, and are not installed as service credentials.

Require `status: "Completed"` in `.state/analysis.json`. `Accepted`,
`NotStarted`, `InProgress`, `Deduped`, a failed job or a timeout is not success.
The Notebook separately waits up to 600 seconds for all required mirrored
source tables before writing history. A newly initialized empty schema is
valid: a completed analysis with zero actual rows must remain `no_data`,
not fabricated consumption.

If the wait times out or the connection is interrupted, rerun the identical
deployment command with the same state directory and `-RunAnalysis`. It
revalidates the platform and resumes the saved job instead of submitting
another one. Even a saved `Completed` result is queried again.

For an actual failed/cancelled/deduplicated job, inspect that exact job in
Fabric first. After fixing the reported cause, keep the old receipt by
renaming only `.state/analysis.json`, then explicitly rerun `-RunAnalysis`.
Never delete `terraform.tfstate`, change targets, silently overwrite the
Notebook definition or insert fake SQL rows to force mirroring readiness.

Check the three receipts on the deployment workstation:

```powershell
$Deployment = Get-Content -LiteralPath '.\.state\deployment.json' -Raw | ConvertFrom-Json
$Setup = Get-Content -LiteralPath '.\.state\postprovision.json' -Raw | ConvertFrom-Json
$Analysis = Get-Content -LiteralPath '.\.state\analysis.json' -Raw | ConvertFrom-Json
if (-not $Setup.initialized -or $Setup.database -ne 'connected' `
    -or $Setup.workspaceId -ne $Deployment.workspace_id `
    -or $Analysis.workspaceId -ne $Deployment.workspace_id `
    -or $Analysis.notebookId -ne $Setup.notebookId -or $Analysis.status -ne 'Completed') {
    throw 'Fabric platform/schema/analysis acceptance is incomplete. Keep the receipts and inspect the explicit error.'
}
'Fabric platform, schema and actual analysis completion verified; runtime identity is a separate acceptance gate.'
```

## Configure the runtime identity

Deployment-user tokens are not unattended service credentials. Use an approved
dedicated runtime identity with only the required database permissions.

* A VM managed identity is suitable only when its tenant and supported authentication path match the Fabric SQL tenant
* A VM identity from another tenant does not automatically gain Fabric access
* For cross-tenant deployments, use an approved application/service principal in the Fabric authentication tenant with the supported certificate flow
* Keep certificate private keys outside the ZIP and Git, readable only by the intended service identity
* Never deploy the administrator's Azure CLI login cache or store an administrator token as a runtime credential

Fabric can create a managed application whose description is
`An identity representing a Fabric Workspace.` Its name can match your
platform name. It is not a VM runtime application: do not append VM
certificates, export credentials, or change its management association.
Use an explicitly approved VM workload identity instead.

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

For v1.5.4 or newer, prefer the guarded runtime connection command rather than
manually replacing the service environment. It first runs the installed
runtime check as the **actual systemd service user**, obtains a fresh workload
SQL token, and verifies all 13 required table permissions. No administrator
token or CLI cache is used. It also checks the combined PEM's permissions,
matching key and validity.

On the deployment workstation, after completing the certificate registration
and scoped grants above, set these explicit parameters:

```powershell
$Runtime = @{
    DeploymentFile = '.\.state\deployment.json'
    AuthenticationTenantId = '<fabric-authentication-tenant-id>'
    ApplicationTenantId = '<application-data-scope-tenant-id>'
    Authentication = 'certificate'
    RuntimeClientId = '<approved-workload-application-client-id>'
    CertificatePath = '/etc/ai-consumption-control-tower-runtime/runtime.pem'
    SshHost = '<full-vm-dns-name>'
    SshUser = '<vm-administrator>'
    SshKeyPath = '<protected-ssh-private-key-path>'
    SshKnownHostsPath = '<verified-known-hosts-path>'
}
.\Connect-FabricRuntime.ps1 @Runtime
```

The first command is **check-only**: it changes neither configuration nor
permissions and does not restart the website. Require `database: "connected"`,
`permissionsVerified: 13` and `configurationActivated: false`.
If it fails, keep the explicit error and resolve the identity/item/SQL
prerequisite. It does not purchase resources, create identities or grant access.

Only after check-only succeeds, explicitly activate:

```powershell
.\Connect-FabricRuntime.ps1 @Runtime -Apply
```

Activation repeats the real service-user check, preserves unrelated
environment values, retains a root-only environment backup, and restarts only
the platform service. It requires the startup SQL probe to become connected.
A failed startup restores the preceding environment and restarts the previous
configuration; an externally changed file/release stops automatic rollback.
The output includes the retained rollback path.

For a supported same-tenant VM managed identity, set
`Authentication = 'managed-identity'`, omit `CertificatePath`, and use the
user-assigned identity's client ID or omit `RuntimeClientId` for a
system-assigned identity. A personal-tenant VM identity cannot authenticate as
a Microsoft-tenant Fabric workspace identity. There is no credential fallback.

The default connects **alert storage only**. Do not pass `-EnableUsage` until
real ingestion provides the full `dbo.ai_usage_daily` view and its SELECT
permissions. With that explicit option, the preflight executes only a
zero-row column/owner/tenant-contract check, then configures the same verified
workload identity for the usage reader. It never creates an empty substitute
view, invents usage or enables background monitoring. A live SQL connection
does not imply real usage data or application API authorization.

Use the non-secret SQL server and database in `.state/deployment.json`.
The server is normalized to a bare hostname; TCP port 1433 is separate.
A website HTTPS certificate managed by Caddy is not an Entra application
identity certificate.

Initialize or grant runtime permissions using an authorized database identity.
Do not grant tenant-wide administrator roles to make a deployment error
disappear. Enable background evaluation only after its runtime identity and
authorized Azure scopes have been verified.

For SSH-independent diagnosis on the VM, the same non-secret context contract
is documented in `fabric-runtime.schema.json`. The executable command
`--fabric-runtime-check` accepts it on stdin only. For installation activation,
use `Connect-FabricRuntime.ps1` or the installed
`Connect-FabricRuntime.sh --apply`; do not store tokens in that JSON.

成功後，`/ai-finops/healthz` 的 `fabricRuntime.status` 與
`alerts.database` 都必須是 `connected`。`controlPlane.database` 是本機
SQLite，不能當成 Fabric 證明。若沒有真實用量 view，預設
`fabricConfigured` 仍為 false 是正確行為，不代表告警 SQL 未連接。

## Direct business configuration

This v1.5.5 opt-in stores tenant-shared business parameters directly in Fabric
SQL, not the public Demo snapshot or local SQLite. The approved workload
identity and genuine Azure Live sign-in remain prerequisites.

1. Install the updated executable and rerun the documented post-provision
   command against the same approved deployment/state. Do not use
   `-InfrastructureOnly` for schema initialization. It idempotently creates
   the two empty tables in [business-configuration.sql](./business-configuration.sql)
   alongside the unchanged alert schema, without seeding a document.
2. In [runtime-grants.sql](./runtime-grants.sql), review the exact database,
   approved client-ID SID and existing principal. Set
   `@GrantBusinessConfiguration = 1` explicitly and apply it as the authorized
   administrator. It adds SELECT/INSERT/UPDATE on
   `dbo.business_configuration` and SELECT/INSERT on
   `dbo.business_configuration_audit`. No DELETE or broad database grants.
3. Keep the existing `$Runtime` parameters and run:

   ```powershell
   .\Connect-FabricRuntime.ps1 @Runtime -EnableBusinessConfiguration
   .\Connect-FabricRuntime.ps1 @Runtime -EnableBusinessConfiguration -Apply
   ```

   Do not execute the second command unless the first reports
   `database: "connected"`, `permissionsVerified: 18` and
   `businessConfiguration: "ready"`. The helper sets
   `FABRIC_BUSINESS_CONFIG_ENABLED=true`, retains the protected rollback and
   requires the same 18 permissions on service startup. Rerunning the helper
   without the option cannot silently disable an already-enabled store.
4. Grant `configuration.view` and, for authorized editors,
   `configuration.edit` in the local portal role manager.
   Viewing depends on `consumption.view`; editing also depends on
   `configuration.view`. Existing non-root roles are not automatically
   escalated. These module permissions do not grant Fabric/Azure permissions.
5. Sign in to the local portal and Azure Live for the permitted data tenant,
   then open `/ai-finops/configuration/`. Read the current Fabric revision.
   An empty database reports `configuration-not-created`, not active defaults.
   Load the explicitly labelled example only for review; change every
   applicable assumption before the first explicit save.
6. Require the saved revision to read back from SQL, reload from a new session,
   and check recent revisions. `expectedRevision: 0` is only for first
   creation. A later save must supply the current revision; HTTP 409 preserves
   unsaved text and requires reload instead of overwriting another editor.
   Each document revision and actor audit are committed atomically.

The exact document fields are available from the protected
`GET /api/configuration/template` endpoint. `usdHkdRate`, health thresholds,
dimension weights and sequential optimization assumptions are global within
the configured tenant. `applications` supports exact-ID overrides for
`budgetHKD`, `baselineTokensPerRequest`, `targetCostPerRequestUSD`,
`smallerModelEligible` and `hasBusinessOutcome`. `models` supports exact-name
`inputRate` and `cacheRate` overrides, in USD per million input tokens.
Both override lists are bounded to 100 entries. Unknown fields, identity
overrides, secrets, invalid ranges, duplicate identifiers and invalid weights
are rejected. An omitted override retains the observed source planning field;
it never invents usage or changes stored `costUSD`, tokens or requests.

Once enabled, private `/api/live/dashboard`, export and assistant requests
read the actual configuration from Fabric every time. Missing configuration
or failed SQL reads return an explicit failure; there is no browser/local
cache or Demo fallback. This does not create the separate
`dbo.ai_usage_daily` ingestion/view contract. Without that contract,
configuration CRUD can work while private usage analytics remains unavailable.
The native `/api/azure/*` bills/Monitor metrics stay in their original
currencies/semantics and do not become fabricated application-level scores.
No automatic model routing, workload shutdown or Azure bill edits occur.

Alert thresholds, schedules and cooldowns remain in the existing owner-scoped
alert center. Configuration documents instead are shared by users with the
required module permission **inside the one configured tenant**; another
tenant is rejected. Passwords/users, licensing, private keys, installation
bootstrap and connection credentials remain in their separate protected
stores. Never enter them into configuration JSON. SQL audit history is
available here; the existing Spark Notebook does not archive these new tables.

The real isolated Trial QA verified create, independent-client readback,
update, stale/concurrent conflict rejection, tenant isolation and three
atomic audit revisions. It used the authorized administration workstation,
not the production service identity. Do not mark the production VM connected
until its own approved identity passes these operations.

繁體中文：更新後先執行原本的 post-provision 初始化空的配置／審計表，
不可只用 `-InfrastructureOnly`。管理員審核並明確啟用
`@GrantBusinessConfiguration = 1` 後，再依序以
`-EnableBusinessConfiguration` 執行唯讀檢查及 `-Apply`，必須驗證
18 項權限。完成平台與 Azure Live 登入，按角色授權後開啟
`/ai-finops/configuration/`，首次儲存前審核範例；後續更改須符合當前版本。
配置直接來自 Fabric，SQL 不可用或尚未建立時不會改用 Demo／本機值。
它不改寫真實帳單、Token 或請求，亦不會自動切換模型。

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

## Azure Live web sign-in

The VM installer configures website HTTPS and the local portal account.
Microsoft Entra sign-in requires a separate application and identity certificate.
This procedure does not enable unattended Fabric SQL, grant Azure RBAC, or
grant organization-wide consent. Use only a directory where you are authorized
to register this web application. A Fabric Trial does not confer that authority.

### Prepare the identity certificate on the VM

Keep the private key on the VM, outside the installed release and company ZIP.
The installed service runs as `aict-service`. In the VM's Bash terminal:
If you save the commands as a script on Windows, use UTF-8 with Linux LF line
endings before transferring it. Do not execute this Bash block in PowerShell.

```bash
set -eu
test "$(systemctl show ai-consumption-control-tower.service --property=User --value)" = aict-service
sudo install -d -o aict-service -g aict-service -m 700 /etc/ai-consumption-control-tower-entra
sudo test ! -e /etc/ai-consumption-control-tower-entra/key.pem
sudo -u aict-service bash -c '
set -eu
umask 077
openssl genrsa -out /etc/ai-consumption-control-tower-entra/key.pem 2048
openssl req -new -x509 -sha256 -days 90 \
  -key /etc/ai-consumption-control-tower-entra/key.pem \
  -out /etc/ai-consumption-control-tower-entra/cert.pem \
  -subj /CN=AI-Consumption-Control-Tower
'
sudo -u aict-service test -r /etc/ai-consumption-control-tower-entra/key.pem
```

An existing key stops this block instead of being overwritten. For an update,
retain the original key or follow your approved certificate-rotation process.
The generated RSA key is unencrypted PKCS8 on the supported Ubuntu/OpenSSL
versions. File and directory permissions protect it.

Using your verified SSH connection, copy only the output of
`sudo cat /etc/ai-consumption-control-tower-entra/cert.pem` to a local
`entra-public.pem`. Do not copy `key.pem`, use the Caddy website certificate,
or put either certificate into a public release.

### Register the dedicated web application

Use PowerShell 7.2 or newer and an existing authorized Azure CLI login.
Complete any required MFA through `az login --tenant <directory-id>`.
Set the explicit inputs below and the local public-certificate path.
`Origin` must contain the customer's HTTPS hostname, without `/ai-finops`
or a trailing path.

```powershell
$ErrorActionPreference = 'Stop'
$CliAccountId = '<explicit-azure-cli-account-id>'
$TenantId = '<authorized-application-directory-id>'
$Origin = 'https://<full-vm-dns-name>'
$ApplicationName = 'AI Consumption Control Tower'
$PublicCertificatePath = '.\entra-public.pem'
$IdentityReceiptPath = '.\azure-live-identity.json'
$OriginUri = [Uri]$Origin
if ($OriginUri.Scheme -ne 'https' -or $OriginUri.AbsolutePath -ne '/' `
    -or $OriginUri.Query -or $OriginUri.Fragment -or $OriginUri.UserInfo) {
    throw 'Origin must be the HTTPS hostname only, without credentials, path, query or fragment.'
}
$Origin = $OriginUri.GetLeftPart([UriPartial]::Authority)
if (Test-Path -LiteralPath $IdentityReceiptPath) {
    throw 'An identity receipt already exists. Reuse that application instead of creating a duplicate.'
}
$PublicPem = Get-Content -LiteralPath $PublicCertificatePath -Raw
if ($PublicPem -match '(?m)^-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}\r?$') {
    throw 'Never copy or provide a private key to the deployment workstation.'
}
$Certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($PublicPem)
if ($Certificate.NotBefore.ToUniversalTime() -gt [DateTime]::UtcNow `
    -or $Certificate.NotAfter.ToUniversalTime() -le [DateTime]::UtcNow) {
    $Certificate.Dispose()
    throw 'The public certificate is not currently valid.'
}
$TokenJson = az account get-access-token --subscription $CliAccountId `
    --resource 'https://graph.microsoft.com/' -o json --only-show-errors
if ($LASTEXITCODE -ne 0) { throw 'Sign in to the authorized application directory first.' }
$Token = $TokenJson | ConvertFrom-Json
if ($Token.tenant -ne $TenantId) { throw 'Azure CLI selected a different directory.' }
$Headers = @{ Authorization = 'Bearer ' + $Token.accessToken }
try {
    $Me = Invoke-RestMethod -Uri 'https://graph.microsoft.com/v1.0/me?$select=id' `
        -Headers $Headers -TimeoutSec 30
    $Body = @{
        displayName = $ApplicationName
        signInAudience = 'AzureADMultipleOrgs'
        web = @{
            redirectUris = @($Origin + '/ai-finops/api/azure/callback')
            implicitGrantSettings = @{
                enableIdTokenIssuance = $false
                enableAccessTokenIssuance = $false
            }
        }
        requiredResourceAccess = @(@{
            resourceAppId = '797f4846-ba00-4fd7-ba43-dac1f8f63013'
            resourceAccess = @(@{
                id = '41094075-9dad-400e-a0bd-54e686782033'
                type = 'Scope'
            })
        })
        'owners@odata.bind' = @('https://graph.microsoft.com/v1.0/users/' + $Me.id)
    }
    $App = Invoke-RestMethod -Method Post `
        -Uri 'https://graph.microsoft.com/v1.0/applications' -Headers $Headers `
        -ContentType 'application/json' -Body ($Body | ConvertTo-Json -Depth 10) -TimeoutSec 60
    $Receipt = @{
        tenantId = $TenantId
        applicationObjectId = $App.id
        clientId = $App.appId
        origin = $Origin
        callback = $Origin + '/ai-finops/api/azure/callback'
    }
    $Receipt | ConvertTo-Json | Set-Content -LiteralPath $IdentityReceiptPath -Encoding utf8
    $Key = @{ keyCredentials = @(@{
        type = 'AsymmetricX509Cert'
        usage = 'Verify'
        displayName = 'Control Tower web sign-in'
        key = [Convert]::ToBase64String($Certificate.RawData)
        startDateTime = $Certificate.NotBefore.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        endDateTime = $Certificate.NotAfter.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    }) }
    Invoke-RestMethod -Method Patch `
        -Uri ('https://graph.microsoft.com/v1.0/applications/' + $App.id) `
        -Headers $Headers -ContentType 'application/json' `
        -Body ($Key | ConvertTo-Json -Depth 6) -TimeoutSec 60 | Out-Null
    Invoke-RestMethod -Method Post -Uri 'https://graph.microsoft.com/v1.0/servicePrincipals' `
        -Headers $Headers -ContentType 'application/json' `
        -Body (@{ appId = $App.appId } | ConvertTo-Json) -TimeoutSec 60 | Out-Null
    $Verified = Invoke-RestMethod `
        -Uri ('https://graph.microsoft.com/v1.0/applications/' + $App.id + '?$select=appId,keyCredentials') `
        -Headers $Headers -TimeoutSec 30
    if ($Verified.appId -ne $App.appId -or @($Verified.keyCredentials).Count -ne 1 `
        -or $Verified.keyCredentials[0].key -cne [Convert]::ToBase64String($Certificate.RawData)) {
        throw 'The application public certificate was not verified. Keep the receipt and investigate.'
    }
    $Receipt | ConvertTo-Json
} finally {
    $Headers = $null
    $Token = $null
    $TokenJson = $null
    $Certificate.Dispose()
}
```

Only Azure Resource Manager's delegated `user_impersonation` scope is declared.
The receipt contains public application identifiers, not a client secret.
Keep it to identify any partially created application if a later command fails.
Do not rerun creation blindly after an error.

If registration is blocked by tenant policy, stop and ask the service owner
to supply an approved application with the same callback, delegated permission
and public certificate. For `ServiceTreeValueMissing`, obtain the legitimate
`ServiceManagementReference`; do not invent one, copy an unrelated service's
association or disable governance. An application registered elsewhere is not
a substitute for an approved Fabric runtime identity.

### Configure and verify the installed service

On the VM, use `sudoedit /etc/ai-consumption-control-tower.env`.
Preserve all existing bootstrap, license, portal-account and storage values.
The installer already sets `AZURE_PORTAL_ORIGIN`; verify or replace that line,
and keep exactly one line for each field below:

```dotenv
AZURE_PORTAL_CLIENT_ID=<clientId-from-azure-live-identity.json>
AZURE_PORTAL_ORIGIN=https://<full-vm-dns-name>
AZURE_PORTAL_PRIVATE_KEY_PATH=/etc/ai-consumption-control-tower-entra/key.pem
AZURE_PORTAL_CERTIFICATE_PATH=/etc/ai-consumption-control-tower-entra/cert.pem
```

For a personal Azure subscription, also set
`AZURE_PORTAL_PERSONAL_TENANT_ID=<subscription-Entra-directory-id>`.
Use the Entra directory where the account is already a member/guest and has
Azure access, not Microsoft's consumer-only directory. This exposes the
separate personal Azure sign-in button. Do not change the default authority to
bypass a company's directory policy.

```bash
sudo systemctl restart ai-consumption-control-tower.service
sudo systemctl is-active ai-consumption-control-tower.service
curl --fail --show-error https://<full-vm-dns-name>/ai-finops/healthz
```

Require `azureLoginConfigured: true`. That flag confirms configuration only.
Sign in to the local portal, finish password rotation and installation
activation, open Azure Live, and click the appropriate Microsoft sign-in button.
Complete the actual account sign-in, user consent and MFA. Do not select
organization-wide consent. Administrator approval may still be required by
your tenant; deployment does not grant it automatically.

Require an authenticated `/ai-finops/api/azure/session` and reconcile actual
subscriptions/resources with the signed-in account's authorized ARM inventory.
Missing Monitor or billing permissions must remain explicit; Demo data is not
proof that Azure Live works. A redirect to Microsoft, a configured health flag,
an administrator CLI token or a fixture test is not a completed web-login test.
Renew and upload the identity certificate before its 90-day expiry. This
certificate is separate from Caddy's automatically renewed HTTPS certificate.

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
