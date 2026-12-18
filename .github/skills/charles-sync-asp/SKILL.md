---
name: charles-sync-asp
description: "Generate fresh partner SPD/ASP status and actionable gap reports with Scout, then publish each validated report to its assigned partner space on Charles's website. Use for Scout 生成 SPD ASP, 更新夥伴資格及缺口報告, 生成並同步 SPD/ASP 到網站, or charles-sync-asp. Includes live-source checks, report quality gates, backups, publication and verification. Maintained with GitHub Copilot."
user-invocable: true
argument-hint: "[scout-root=...] [generator=...]"
---

# Charles Scout SPD and ASP Sync

## Overview

Run the complete **Scout live retrieval -> report generation -> quality review ->
partner-specific publication -> live verification** workflow. A successful
upload of existing files is not a successful fresh-generation run.

This skill handles SPD/ASP only. Keep `/charles-sync-pmx-fte` available for the
broader PMX/FTE workflow, but do not refresh PMX projects, FTE snapshots, Pioneer
records, or other business data merely because this skill was invoked.

## Prerequisites

- Use the full website repository on Windows, PowerShell 7.4+, and Node.js 22+
  with global `fetch` and `WebSocket`. The combined sync package's bundled Scout
  reader supports a fresh environment without a private adjacent workspace.
  The legacy adjacent Scout generator remains optional, reviewed tooling.
- Reuse the authenticated Partner Center / PrOSE browser at
  `http://127.0.0.1:9333`. Login/MFA that needs user input is a blocker.
- Reuse the website's existing deployment connection and encrypted credential.
  Never print/persist source tokens or cookies, read saved token text files, copy
  browser profiles, or paste source credentials into commands or artifacts.
  Let the shared publisher handle the existing encrypted deployment credential.
- Sources are read-only. Do not change Partner Center enrolment, applications,
  permissions, or other upstream business records.

## Quick Start

Invoke `/charles-sync-asp` in this workspace. The default is **generate fresh and
publish**, not re-upload the latest directory. Only use publication-only behavior
when the user explicitly requests existing files.

## Parameters

| Input | Default | Meaning |
| --- | --- | --- |
| `scout-root` | New private evidence directory outside Git | Scout source evidence and approved report output |
| `generator` | Bundled source reader plus source-backed report authoring | Optional reviewed legacy draft generator |

Resolve the website root with `git rev-parse --show-toplevel`. For a new
environment, use `Initialize-SyncEnvironment.ps1` from the combined sync package,
following its connector guide, then run `-Action Scout -SourceDirectory` with a
new private directory. All mapped identities come from the literal report map;
the reader never executes the legacy publication script.

If explicitly using the optional old workspace instead, the inspected legacy
entry point is `run_weekly_spd_asp_2026-11-17_node.js`. Review it before use.
Its `rootDir` must match the resolved workspace; its draft renderer has the
limitations described below and is not required by the portable package.

## Required Steps

### Step 1: Inspect and establish a baseline

Read the portal README, the existing
[partner report map](../../../sync-spdasp-reports.ps1), and the shared
[guarded publisher](../charles-sync-pmx-fte/scripts/Publish-PartnerReports.ps1).
Read the legacy script as configuration only; never execute its password-bearing
shell publication or backup-deletion code.

Preserve unrelated Git changes and inspect the live `/healthz`, report wrapper,
protected endpoint, and assigned filenames. Retain the current report hashes.
Use the existing ten-partner map as the identity authority; do not substitute
similarly named companies or expand the portfolio without permission.

### Step 2: Retrieve fresh Scout data

Prefer the bundled `Scout` action. It reads partnerSearch, designation summary,
all ASP enrolments, every program's prequalifications and reviewed ResourceData
routes. It requires unique exact global IDs, populated payloads, and complete
program coverage. It blocks unknown routes rather than silently dropping ASPs.
Its receipt identifies a new evidence directory and explicitly says no reports
were generated or published. `_raw_fetch.json` contains the evidence object's
`partners`, `startedAt`, `completedAt`, `readOnly` and `complete` fields.
These are private source records, never publication inputs.

Inspect any optional legacy generator before running it. The reviewed entry point
has **no CLI flags**, no `--help`, and no dry-run mode; passing a help flag would
still run it. `CDP_PORT` is its supported browser-port environment setting.

Capture the actual UTC start time and existing Scout output directories. Check
Node syntax, confirm the authenticated Partner Center / PrOSE tab, and run the
reviewed generator with Node. Check its process exit code. Keep authentication
material in memory and never dump the browser context, headers, or cookies.

The current fetch chain reads `partnerSearch`, `solutionspartner/summary`,
`AdvancedSpecialization/enrolment`, per-program `prequalifications`, and
`ResourceData/{path}` from the existing Partner Programs APIs using GET requests.
Do not use the unrelated CRM PMX project token as a PrOSE credential.

For that legacy generator only, capture `outDir`, `count`, and `summary`. It must name
a newly generated directory containing ten partner reports, `_summary.json`,
and `_raw_fetch.json`. The generator names folders to the Hong Kong minute;
if that folder existed before this run, wait for a new minute rather than mixing
runs or deleting an existing export.

Reject non-JSON/login payloads, failed source calls, partial partner sets, or a
receipt pointing outside the selected Scout workspace. Validate every raw
partner's requested ID, returned `partnerNetworkId`, account type and `accountId`.
The generator's first-search-result fallback is not proof of identity.
Summary/enrolment payloads must have their expected populated data structures.
Retain source evidence privately; a new HTML timestamp is not source freshness.

### Step 3: Generate and verify actionable reports

Treat the current Scout exporter's HTML as a **draft** until these checks pass.
Use the previously approved detailed report layout, filters, four-indicator
status presentation, green achieved items and red actionable gaps. Reuse an old
report as a layout reference only, never as current data.

- List every SPD area and ASP with its name and status visible. All individual
  details, including gaps, start collapsed; click or keyboard activation expands
  only the selected disclosure. Do not default-open any detail row.
- Replace free-text specialization search with a dropdown populated from every
  actual source ASP name/ID. Retain All and Gaps only filtering. Selection filters
  rows without automatically opening them; no typing is required.
- Include all source SPD solution areas and every returned ASP; verify program
  coverage against the live enrolment payload, not a fixed ASP count.
- Put AI Platform, AI Apps, Infra/DB Migration, Analytics, M365 Copilot, Data
  Security and IAM first. Keep other ASPs accessible in **More**.
- Determine designation/qualification using PrOSE enrolment eligibility and
  official prequalification criteria. A score of 70 alone is not achievement;
  never collapse unrelated Azure designations into a default Data & AI baseline.
- For designation gaps, include the Partner Center Solutions Partner
  **View details** recommendations and a source link, not just competency codes.
- Derive ACR, customer and certification gaps from the actual current values,
  official thresholds and applicable program requirements. Preserve unknown
  values explicitly; do not replace missing counts with zero, assume each
  certification threshold is one, or invent an ACR target.
- Give each ASP its own next action from its actual missing criterion. Do not
  repeat a generic audit instruction for every program or present a failing
  source request as a genuine partner gap.
- Show enrolment start and expiry/end dates when enrolled. If the source does
  not supply a date, label it unavailable and retain the evidence; never infer it.
- Retain exact legal names, Partner One IDs, source timestamps, and traceable
  status meanings. Do not add regional totals as a partner's own results.

The bundled reader does not render or estimate gaps. Author the approved
actionable report layout from its actual evidence, retrieving official Solutions
Partner View details recommendations for designation gaps. Retain the report's
expected identity, source date and every returned ASP; never relabel old HTML
as a fresh generation.

Known limitations in the optional legacy renderer include score-only SPD
achievement, default certification estimates, generic next actions, and
incomplete treatment of failed detail/resource reads. A zero exit code does not
waive these checks. Inspect the authenticated detail/resource evidence, correct
the Scout generation path or regenerate from that evidence when necessary,
and rerun validation before publication. Do not patch unexplained numbers into
HTML. If authoritative evidence cannot be obtained, stop with the specific
blocker and leave the existing live report set in place.

The `_summary.json` newsletter subjects are metadata only. Do not create drafts,
send emails, submit enrolment forms, or message partners.

#### Required report interface pass

After the source-backed actionable report quality gates, run
[apply-report-ui.cjs](scripts/apply-report-ui.cjs) against that exact validated
ten-partner output and a separate new output directory:

```powershell
node .\scripts\apply-report-ui.cjs <validatedSourceDirectory> <newOutputDirectory>
node --test .\scripts\apply-report-ui.test.cjs
```

Run these commands from this skill directory. The interface pass retains all
source names, statuses, metrics, recommendations, dates and links, including
original source/generation timestamps. It updates only layout, controls, output
paths and report hashes. Publish the interface pass's exact receipt, not the
pre-pass report folder. The More section still lists non-priority ASP summaries;
their individual details remain collapsed. Repeated passes are idempotent.

Verify zero initially open disclosures, every source program in the selector,
click/keyboard expansion, combined selection/gap filtering and mobile layout.
An unsupported report layout blocks publication rather than discarding rows.
For an explicitly requested layout-only update, use the current validated live
report set as input and preserve its real source timestamp; do not claim a fresh
source extraction or refresh PMX/FTE merely to change the presentation.

### Step 4: Validate and publish to the correct spaces

Use the shared publisher with `-SourceDirectory` set to the **current validated
receipt's** output directory, first with `-ValidateOnly`, then without that
switch. Do not guess the newest folder or silently switch to an archived run.

The publisher requires the ten exact mapped HTML filenames, expected Partner
One IDs and legal names, and valid embedded-script syntax. It publishes only
those HTML files, not `_raw_fetch.json`, `_summary.json`, or other sidecars.
It retains private live/local rollback copies and hash-checks the upload.

Keep its local portal copies and the existing daily task's canonical input files
byte-identical to the published source so a later run cannot revert the reports.
Retain the publication result, report manifest, source receipt, quality evidence,
and rollback path outside the skill. No app deployment or server restart is
needed. Do not change scheduled tasks or provision resources.

### Step 5: Verify the actual live result

Require all ten live file hashes and identities to match the validated report
manifest. Compare the actual server partner map with the publication map. Check
the existing **View all SPD / ASP status & Gap analysis** button -> `/spdasp-status`
-> protected `/api/spdasp-report` flow. Reports belong in that partner-specific
entry, not Resources Center or a public download directory.

The API must use the authorized selected partner, not query-supplied filenames.
Verify Home, wrapper and health HTTPS responses, database-connected health,
anonymous report API responses of 401, and raw report/JSON URLs of 404.
Use the existing partner-scope tests when relevant and label fixture-based
checks; do not claim a real-account click-through unless one was performed.

Do not require the combined PMX/FTE verifier's source-freshness checks for this
SPD/ASP-only task, and do not refresh unrelated sources just to satisfy them.

Report the live source/generation timestamps in Hong Kong time, ten mapped
reports, actual publication/verification results, explicit source gaps, and
backup location. If generation, quality review, publication, or verification
fails, clearly state that the complete refresh has not succeeded and identify
what is still unchanged or unverified.

## Troubleshooting

- Expired authentication requires normal sign-in/MFA, not an archived token file.
- Source errors or uncertain identities block publication, even if HTML exists.
- Missing criteria require live View details/prequalification evidence, not
  guessed numeric gaps or success-shaped defaults.
- Preserve the live reports and rollback evidence on failure. Never commit,
  push, approve access, or modify upstream business data as part of this skill.

Maintained for this repository's owner with GitHub Copilot.
