---
name: charles-sync-pmx-fte
description: "Run Charles's complete partner website synchronization: read all authorized PMX projects/deliverables/tasks and FTE metrics, publish and reconcile website/database data, and place supplied Scout SPD/ASP gap reports in each partner's existing report button. Use for 更新 PMX 和 FTE 狀態, 同步網站全部數據, 更新夥伴 SPD/ASP 報告, or Charles partner sync. Maintained with GitHub Copilot."
user-invocable: true
argument-hint: "[report-directory=Scout export folder]"
---

# Charles PMX, FTE and Partner Report Sync

## Overview

Refresh the existing live partner portal from authenticated, read-only PMX and
FTE sources. Success requires source-to-website reconciliation, not merely a
successful upload or scheduled-task result. Include the PMX project view, offer
statuses, Pioneer database records, ten-partner FTE Tracking, and Synnex reseller
FTE database records used by both the distributor page and Excel export.
Read every authorized project, deliverable and task across all PMX pages, not just
visible rows or status labels. Preserve all nineteen FTE metrics, source dates,
identities and source gaps for the existing partner scope.

Also publish the ten supplied Scout HTML SPD/ASP reports to each partner's
existing **View all SPD / ASP status & Gap analysis** button. These are separate
Scout/Partner Center reports; do not pretend PMX or FTE supplies SPD/ASP eligibility.
Do not upload `_raw_fetch.json`, `_summary.json`, or other internal sidecars.

## Prerequisites

- Run from a complete clone of this repository on an authorized Windows computer.
- Use PowerShell 7.4+, Azure CLI, Node.js 22+ with global WebSocket support, Git,
  Edge and PuTTY. For a new environment or an explicit restoration request, use
  the [connector onboarding guide](references/connectors.md) and bundled
  initializer. Missing tools are recoverable setup work, not an automatic stop.
  Never bypass native approval, source authorization or security controls.
- Reuse existing company PMX authentication without changing the default Azure
  deployment account. Tokens stay in memory and never enter arguments or files.
- FTE requires the authenticated Frontier Transformation Engineer Dashboard in
  the managed browser at `http://127.0.0.1:9333`. Reuse that browser session.
- Reuse this computer's encrypted deployment credential without displaying it.
  A new computer must create its own DPAPI credential and normal source sign-ins;
  never transfer credentials, browser profiles or authentication caches.

## Quick Start

Invoke `/charles-sync-pmx-fte` in this workspace, or ask for Charles partner sync.
Default scope includes both live sources and partner report publication.
Use the report folder explicitly supplied in the conversation. For later runs,
accept `report-directory=...`; if none is supplied, locate and validate the latest
complete Scout report set and its source date, or ask rather than republishing
old files as current. No new infrastructure is required.

For a fresh clone, follow the
[complete tool, connector, authentication and task setup](references/connectors.md).
The [machine-readable inventory](connectors.json) includes all required runtime
files and source/deployment endpoints. Optional agent MCP configuration is
provided separately; it is not required by the synchronization scripts.

Run the initializer's default `Check` without side effects. Use explicit
`Install`, `ConfigureDeployment`, `OpenSources`, `RestorePrivateInputs` and
`RegisterTasks` actions only for authorized onboarding/restoration.
Its `Fte`, `Pmx`, `Scout` and `Reports` actions use the bundled connectors.
`Scout` retrieves fresh private evidence; `Reports` publishes approved HTML.
Neither action alone constitutes fresh report generation and live verification.

## Parameters Reference

The report publisher requires `SourceDirectory` and optionally accepts
`CanonicalDirectory` for this computer's daily input folder,
`WorkDirectory` for private backups/evidence, `RepositoryRoot`, and
`ValidateOnly`. Validate-only never uploads, reads credentials, or replaces files.

The bundled verifier takes these positional arguments:

| Argument | Required | Meaning |
| --- | --- | --- |
| `appDirectory` | Yes | Existing portal directory on the VM |
| `--baseline` | Baseline mode | Report code/data hashes and preserved-field fingerprint without requiring fresh data |
| `startedAt` | Verification mode | UTC ISO timestamp captured before starting either source refresh |
| `manifestFile` | Verification mode | Three snapshot hashes plus `spdAspReports`, the ten mapped report identities/hashes |

Use either `appDirectory --baseline` or
`appDirectory startedAt manifestFile`. Never include credentials in a manifest.

## Required Steps

### Step 1: Inspect and retain a baseline

Resolve the repository root with `git rev-parse --show-toplevel`. Read the portal
README and the current root PMX/FTE synchronization scripts. Inspect
`git status --short`; preserve unrelated staged and unstaged work.

Inspect live HTTPS and database health. Stage the
[read-only verifier](./scripts/verify-live-data.cjs) privately on the existing VM,
outside the web root, using the documented deployment connection. Run baseline
mode and retain its code hashes and `unrelatedStatusFieldsSha256`. Back up the
three current source snapshots locally and on the VM before replacing data.
Do not upload the repository, environment files, browser profiles, or credentials.

### Step 2: Confirm both authenticated sources

Verify the company Azure CLI context can obtain a PMX CRM token without printing
it. Do not switch the default subscription. Use only the documented owner-scoped
GET reader; never create, update, or delete PMX records.

Inspect the managed browser's page list. If the FTE report tab is missing but the
browser is available, open the exact report URL documented in the portal's FTE
exporter in a background tab. Reuse an existing managed profile. On a new machine,
the explicit onboarding action can create a dedicated loopback-only profile;
never copy cookies or use a profile to bypass source authorization.
If authentication or MFA needs user input,
stop and request it; do not claim synchronization succeeded.

Power BI semantic-query POSTs are read queries, not permission to refresh the
upstream model or modify business data. Preserve source nulls and real zeroes.

### Step 3: Validate and run the existing workflows

Capture a UTC start timestamp. Run the existing focused PMX/FTE extraction,
publication, reconciliation, and access-control tests. Validate PowerShell and
publisher syntax. Do not hardcode matched-partner counts from a previous run.

Inspect the existing scheduled task actions and confirm they point to this
repository. Do not overlap an active run. Run
`GCPS-Partner-FTE-Daily-Sync`, wait for its new run to finish, and require result
zero. Then run `GCPS-PMX-Status-Daily-Sync` and require its new run to finish with
result zero. If tasks are unavailable, use the bundled `Fte` and `Pmx` runner
actions directly after confirming no active source/publication job. When the
user requests environment restoration, the initializer can restore the documented
interactive limited tasks. Do not change schedules during a routine data refresh.

FTE publication must run the importer's `--fte-only` mode and retain its private
backup. Updating JSON files alone leaves the reseller page and Excel stale.
Never use the no-argument full-replacement importer for an FTE refresh.
PMX publication must retain snapshot/Pioneer backups, complete coverage,
source-exact statuses, and repeat-sync idempotency.

Check exit codes and current-run log timestamps. A failure remains a failure;
retain evidence and rollback backups instead of reporting partial success.

### Step 4: Publish the supplied partner reports

For a request to generate fresh Scout SPD/ASP reports, follow the dedicated
`/charles-sync-asp` generation and quality-review workflow first. A supplied
completed report folder can instead enter the publication steps below.
The bundled `Scout` action and [GET-only reader](scripts/Read-ScoutSource.cjs)
remove the dependency on a private adjacent Scout workspace for source retrieval.
They retain exact partner identity, all returned programs, prequalifications and
ResourceData in a new private evidence directory. Unknown program routes or
failed detail reads block completion; do not infer missing values or achievement.
Author/review reports from that evidence and official View details
recommendations; raw retrieval alone is not a rendered or approved report.

Run [Publish-PartnerReports.ps1](./scripts/Publish-PartnerReports.ps1) first with
`-ValidateOnly` and the selected `-SourceDirectory`, then without that switch.
Its `-RepositoryRoot` defaults to this workspace; supply it explicitly if needed.
It reads only the literal partner mapping in the legacy report script; it does
not execute that script's password-bearing publication or backup-deletion code.

Require exactly the ten expected HTML filenames, each expected Partner One ID
and legal name. Validate scripts without executing report content. Publication
stages only those ten mapped files, verifies hashes, retains a private live
rollback set, and checks HTTPS/protected report access. No application deployment
or server restart is needed for report replacement.

Keep the scheduled report job's canonical input files and the portal's local
report files byte-identical to the published source, with backups and concurrent
change guards. Otherwise tomorrow's existing job could revert today's reports.
Do not change its schedule or overwrite unrelated local files.
Retain the publisher's manifest and rollback location for final verification.

### Step 5: Reconcile actual production data

Build a private manifest from the two locally generated FTE file hashes and the
PMX publication hash reported by the successful current run. Run the bundled
verifier on the VM with the start timestamp and manifest. Merge the publisher's
`spdAspReports` entries into that manifest. The verifier must check all ten actual
server partner mappings, file hashes, legal identities and source timestamps,
and the real button-to-viewer-to-protected-API wiring.

Require fresh timestamps, exact source hashes, complete PMX coverage, all
PMX-owned Pioneer fields, partner-scoped offer identities/statuses/dates,
all nineteen FTE metrics, every tracked reseller MPN, and FTE database timestamps.
Missing or ambiguous source matches stay explicit, never guessed or changed to
zero. The verifier must return `ok: true`; old server layouts or missing fields
are blockers, not reasons to skip an assertion.

Compare preserved-field and code fingerprints with baseline. Investigate any
unexpected change; never deploy unrelated dirty application files to resolve it.
If a synchronization code defect requires a repair, use focused tests,
live-version staging, hash guards, and rollback backups before activating.
After verification, retrieve the exact published PMX snapshot through the
authorized deployment connection, verify its publication hash, and update the
backed-up local snapshot too. Do not mix extraction runs or rewrite timestamps;
the local three-file source bundle must match production.

### Step 6: Verify HTTPS and report truthfully

Verify the public Home and health endpoints return 200 and the database reports
connected. Anonymous requests to the actual PMX, FTE, offer, Pioneer, distributor,
and Excel APIs, including `/api/spdasp-report`, must return 401. Raw snapshot and
report-file URLs must return 404. The public `/spdasp-status` wrapper may return
200, but must not contain any private report body without authentication. Distinguish
live anonymous checks, actual production-data checks, and fixture-only role tests;
never impersonate accounts or change access grants to obtain test access.

Report source timestamps in Hong Kong time, refreshed record/match counts,
remaining source gaps, task results, and backup retention. Explain that existing
daily runs depend on this computer, network, and valid sign-ins. Do not promise
continuous real-time updates or a newer upstream Power BI dataset than was
actually returned. No commits, pushes, PMX/FTE writes, permission changes, or
unrelated business-data edits are authorized by this skill.

## Script Reference

[Initialize-SyncEnvironment.ps1](scripts/Initialize-SyncEnvironment.ps1) provides
read-only default inspection plus explicit installation, local source-browser
setup, verified deployment onboarding, private-input recovery, task registration
and source/publication actions. See the [connector guide](references/connectors.md)
for exact commands, authentication boundaries, optional MCP setup and recovery.

[Read-ScoutSource.cjs](scripts/Read-ScoutSource.cjs) uses authenticated in-memory
Partner Center context and bounded GET-only requests. It never writes tokens,
generates HTML or uploads internal source sidecars.

[Invoke-DeploymentTransport.ps1](scripts/Invoke-DeploymentTransport.ps1) resolves
installed PuTTY tools, verifies existing host trust, and supplies the password
through a random current-user-only named pipe. It supports non-overwriting
recovery of only the five documented private input JSON files.

[verify-live-data.cjs](./scripts/verify-live-data.cjs) is read-only and runs against
the existing VM application and MySQL configuration. It does not start a server,
create accounts, publish data, or invoke the application's startup migrations.
Its JSON output contains verification metadata, not partner record contents or
credentials. Keep manifests, baseline reports, and backups outside the skill.

[Publish-PartnerReports.ps1](./scripts/Publish-PartnerReports.ps1) uses
[publish-partner-reports.sh](./scripts/publish-partner-reports.sh) for guarded
publication on the existing VM. Reports and credentials are never bundled in
this skill. Original Scout exports remain unchanged.

## Troubleshooting

- An FTE connection error requires restoring the managed browser/report sign-in,
  not republishing an old snapshot with a new timestamp.
- A task result of zero with old reseller data is not success. Verify that the
  FTE-only database import ran and all MPN rows match the current snapshot.
- An offer status derived from workbook reconciliation can be stale. Require
  the direct PMX snapshot identity/status projection checked by the verifier.
- Expired authentication requires the owner's normal sign-in/MFA flow.
- If publication or final verification is blocked, clearly state which website
  surfaces remain unverified or unchanged and retain the rollback location.
- A filename, legal-name or Partner One ID mismatch blocks report publication;
  never guess a partner from a similar name or put reports in generic resources.

Maintained for this repository's owner with GitHub Copilot.
