---
title: AI Consumption Control Tower
description: Independent bilingual AI usage intelligence portal with synthetic Demo, delegated Entra Azure Live data and protected Fabric SQL connectivity.
---

## Experience

Verified Demo preview:
<https://charlesdeng.eastasia.cloudapp.azure.com/ai-finops/>

The standalone AI FinOps hostname is pending approval for a dedicated Azure
public IP. The approved Fabric trial now contains a verified writable SQL
Database, Lakehouse and executed Spark analysis notebook. The live website's
unattended Fabric connection is not enabled. Azure Live uses delegated Entra
authentication and does not require Fabric to sign in.

React and TypeScript provide consumption overview, six cross-page filters,
application drill-down, explainable health scoring, model analysis, optimization
scenarios, JSON summary export and a bilingual evidence-led assistant.
The UI supports light/dark themes, keyboard navigation and mobile layouts.

Demo and Azure Live now share the same navigation, page headings, four-card KPI
layout, overview panels, daily consumption chart and Segoe UI typography. The
header's Data source selector switches sources within one dashboard;
`?source=live` opens Azure mode and the existing `/live/` entry remains compatible.
Each source retains its own data: Demo KPI values, filters and analyses are
unchanged, while Live never substitutes synthetic values for missing telemetry.
Real Azure costs retain their native currencies. Application attribution,
growth, health scores and optimization savings remain unavailable unless their
required evidence exists. The Live assistant summarizes current Azure evidence
without consulting Demo or claiming a connected generative model.

Both overview modes include a minute-granularity panel with hour/day viewing
windows and start/stop controls. Demo generates explicitly labelled synthetic
minute samples locally and does not alter its existing KPI totals or query Azure.
Live keeps the protected native PT1M reads, tenant/subscription/resource scopes,
Hong Kong-time evidence, missing-data gaps and 60-second polling behavior.
Switching back to Demo cancels Live reads but does not sign out the Azure session;
the explicit Azure sign-out control remains available.

Login, Demo and Live use Segoe UI through the shared `--cp-font-family` token,
including charts, alert forms, assistant dialogs, table ranks and workflow steps.
Existing font sizes and weights are preserved. Devices without Segoe UI use the
declared fallback families; no font binaries are downloaded or bundled.

The visual theme restores the Microsoft-blue accent and blue/purple/teal heading
gradient, with the original deep-blue dark palette. Numerical KPIs remain solid.
Semantic colors distinguish breached, normal and missing-data states.
Components use the shared Clawpilot CSS variables in both themes.
Explicit `scoutTheme=light` and `scoutTheme=dark` query parameters are supported;
the default stays light even when the device prefers dark mode.

Public Demo uses deterministic synthetic records only. It imports no financial,
partner, customer or production data from other applications in this repository.
The assistant currently uses deterministic analytics, not a generative model or
Fabric Data Agent. Web requests do not provision capacity, ingestion pipelines
or semantic models. Explicit setup commands manage the dedicated Fabric items.

## Development

Use Node.js 22 or newer:

```powershell
npm ci
npm run build
npm test
npm run check
npm run test:ui
npm start
```

The API and built frontend listen on `127.0.0.1:8096`. For frontend development,
run `npm start` and `npm run dev` in separate terminals. Vite proxies API requests.
Install the Playwright Chromium browser if the test runner reports it missing:
`npx playwright install chromium`.

## Metrics and scoring

MTD cards use calendar-month UTC data, independent of the 7/30/60-day trend.
Growth compares MTD average daily tokens with the prior complete month's daily
average. It is not full-month MoM growth. Missing prior/current observations
remove the growth figure. Missing days remain gaps in charts.

Input tokens include cached input; total tokens are input plus output, not input
plus output plus cached. Illustrative input, output and cached prices are marked
as examples, not Azure quotes. USD costs use a configured USD/HKD rate of 7.8 by
default, not a live FX feed. Real costs remain estimates until reconciled with
Azure Cost Management.

Health policies are explicit in `analytics.js`:

| Dimension | Weight | Policy targets |
| --- | --- | --- |
| Cost efficiency | 30% | Token/request baseline, cost/request target, output/input ≤0.35, cached input ≥35% |
| Reliability | 25% | Error rate ≤0.5%, throttling ≤0.2%, mean daily p95 ≤1,500 ms |
| Model efficiency | 25% | No tagged smaller-model candidate, token/request ≤1.1× baseline, output/input ≤0.4 |
| Governance | 20% | Named owner, classified environment, MTD spend within monthly budget, tracked business outcome |

Scores are policy-based rather than an industry standard. Application component
scores are rounded before weighted aggregation. Portfolio scores are token-weighted.
Green starts at 80; amber starts at 65. Missing required measures suppress the
overall score instead of renormalizing known dimensions into a healthy result.
Latency is a request-weighted mean of daily p95 observations, not a global p95.

Savings are scenarios against month-to-date spend, not monthly forecasts:
45% model reduction for tagged candidates, 12% of remaining cost for oversized
prompts, incremental caching to 35% adjusted for preceding scenarios, then 15% of
remaining untracked development spend. They never exceed the application's
MTD spend. Verify task quality, cache eligibility, business outcomes and actual
pricing before changing workloads. No automatic routing or business writes occur.

## Connect Azure Live data

The v1.5.6 installer supplies a separate guarded **VM-to-Fabric runtime**
connection workflow. Follow
[Connect the approved runtime identity](./deployment/fabric/README.md#configure-the-runtime-identity)
to check the actual systemd workload identity before explicit activation,
retain a protected rollback backup, and verify SQL on service startup.
Microsoft browser sign-in, Fabric platform provisioning and VM runtime
authentication are separate gates; a working Demo or local SQLite health
field does not establish a Fabric connection.
Confirm the
[required authorization before deployment](./deployment/fabric/README.md#required-authorization-before-deployment)
before expecting a complete connected installation. The public package does
not include a preauthorized tenant identity or an accepted delegated Fabric
SQL browser-session mode; native administrator-consent refusal must be
resolved by an authorized tenant administrator, not a token fallback.

Business configuration has a separate protected editor at
[/ai-finops/configuration/](https://charlesdeng.eastasia.cloudapp.azure.com/ai-finops/configuration/).
After the approved runtime connection, explicitly enable
`-EnableBusinessConfiguration` and require all 18 object permissions.
Follow [Direct business configuration](./deployment/fabric/README.md#direct-business-configuration).
Tenant-shared budgets, model input/cache rates, FX, health policies and
optimization assumptions are read directly from Fabric SQL on each configured
private Fabric-usage analytics request. Saves use revisions and atomic SQL
audit history; a missing/unavailable document never falls back to local or
Demo values. Existing non-root roles need explicit configuration permissions.
Alert thresholds, schedules and cooldowns continue to use their existing
owner-scoped Fabric alert tables. Authentication, licensing, secrets and
bootstrap configuration remain separate.

These are planning parameters, not replacements for native Azure bills or
Monitor observations. Native `/api/azure/*` data, Demo and actual workload
routing remain unchanged. The existing Notebook does not archive the new
configuration history. Actual isolated QA SQL create/read/update/conflict/audit
tests passed under an authorized workstation administrator; this does not
accept the still-unconfigured production VM workload identity.

The Demo remains at `/ai-finops/`. The independent Live experience is at
`/ai-finops/live/`; the Demo connection button opens that page.
It supports company and personal Azure subscriptions through their Entra
directories. Consumer-only Microsoft account authentication is not supported;
use the Azure directory ID for a personal subscription when needed.
The default Microsoft Entra button uses the `organizations` authority, which
does not directly accept consumer Microsoft accounts. Configure
`AZURE_PORTAL_PERSONAL_TENANT_ID` to expose a separate personal Azure sign-in
button that goes directly to the existing subscription's Entra directory.
The account must already be a member/guest of that directory and have Azure
RBAC access. For another personal subscription, use its own directory ID.
This does not enable consumer-directory tokens, create guest users or grant
resource access. ARM itself remains an organizational-directory API.

The backend uses authorization code flow with PKCE, state and nonce verification,
RS256-signed ID tokens and a certificate-backed confidential client. It requests
delegated Azure `user_impersonation` plus OpenID/profile/offline access. It does
not use the developer CLI token, an app-only Azure identity or browser-provided
roles. ARM and Cost Management enforce the signed-in user's existing permissions.
No Azure RBAC roles or tenant-wide administrator consent are granted by deployment.
Company policy may require a tenant administrator to consent before sign-in works.

Register a dedicated multi-tenant Entra web application (`AzureADMultipleOrgs`),
disable implicit grants, add the Azure Service Management delegated permission,
and register this exact callback:
`https://charlesdeng.eastasia.cloudapp.azure.com/ai-finops/api/azure/callback`.
Configure `AZURE_PORTAL_CLIENT_ID`, `AZURE_PORTAL_ORIGIN` (origin only), and
certificate/key paths using the protected systemd environment file.
Do not add the certificate private key to any release or repository.
Renew and upload the certificate before its configured expiry.
For a customer VM, use its own HTTPS hostname, not this site's callback.
The [customer deployment procedure](./deployment/fabric/README.md#azure-live-web-sign-in)
covers the dedicated application, VM-only private key, exact environment fields
and genuine browser sign-in. It is also included in the company ZIP.

Azure access and refresh tokens live only in backend memory. The browser holds
an opaque Secure/HttpOnly/SameSite=Lax session cookie scoped to the portal.
Sessions expire after eight hours; restart invalidates sessions and requires
sign-in again. Refresh is serialized per session. Logout invalidates the portal
session and requires a same-origin POST; it does not sign out other Microsoft apps.
Session/transaction maps are bounded and expired entries are pruned.

The Live page reads the following independent sources:

| Surface | Source and semantics |
|---------|----------------------|
| Directories/subscriptions/accounts/model deployments | ARM GET APIs; account kinds OpenAI and AIServices; not application attribution |
| Input/output tokens | Supported Azure Monitor `ProcessedPromptTokens` and `GeneratedTokens`, resource-wide daily Total |
| Calls/errors | Generic service metrics remain explicitly separate from OpenAI requests and token counts |
| Cache/latency | Supported daily Average metrics; unweighted mean daily averages, not global p95 or token-weighted cache ratio |
| Actual metered usage | Azure Consumption UsageDetails, exact resource ID, daily billing meter quantities and native line costs; not Monitor telemetry |
| Native Monitor trend | Resource-wide Total/Average at PT1M, PT1H or P1D; daily chart by default, automatic refresh opt-in |
| Billed cost | Cost Management ActualCost, daily PreTaxCost SUM, calendar MTD, exact ResourceId filter; no model/app allocation |
| App/department/customer/outcomes | Not connected; needs existing APIM/App Insights/Log Analytics enrichment |
| Health/growth/savings | Unavailable until sufficient workload, comparison, budget and quality evidence exists; no synthetic values |

Usage windows cover 7/30/60 inclusive UTC calendar days through the query time.
Today is partial. Cost remains calendar MTD independently of the usage window.
Input plus output requires both observations for a day; missing days stay chart
gaps, and the card reports the observed-day coverage, not an assumed complete total.
Cached input is not added again. Costs retain native billing currencies separately,
including credits/refunds, with no configured Demo FX conversion. Billing can lag
usage and is subject to later adjustments. Empty billing is not invented zero spend.

### Daily billing charts

Actual metered usage now includes a daily chart above the unchanged raw records.
Select one billing meter, raw unit and native currency, then choose billed token
equivalent, meter quantity or line cost. Token equivalents are available only
when the meter explicitly states `1K Tokens` or `1M Tokens`. Input, cached input
and output meters remain separate; other units are never converted to tokens.
Rows for the same day and selected series are summed. Distinct units/currencies
are not combined or converted. Negative adjustments and real zeros remain
visible, missing UTC dates stay gaps, and one observed date has a visible marker
with an insufficient-trend notice. Chart labels/tooltips retain up to nine
fractional digits; the raw table keeps its existing quantity/cost precision.
These are delayed billing records, not minute token telemetry.

### Native Monitor chart and optional updates

Live now opens with a tenant overview. Leaving Subscription on its tenant option
aggregates all currently discoverable AIServices/OpenAI resources in subscriptions
whose `tenantId` matches the signed-in directory. Selecting a subscription keeps
all its AI resources selected; selecting a resource explicitly drills down to the
existing resource dashboard. No first subscription or resource is auto-selected.
The scope summary provides subscription totals and resource drill-down controls.

These are totals for accessible, current AI inventory, not every Azure service or
the full tenant invoice. Deleted resources and subscriptions/resources hidden by
Azure permissions may be absent. Failed subscription discovery has an unknown
resource count, not zero. Each source reports resource-read coverage, and minute
buckets report their contributing-resource count. A numeric partial bucket is
labelled as a known subtotal, not a complete tenant observation. A missing bucket
remains null; a genuine reported zero remains zero.

Only additive Monitor `Total` metrics with matching units are combined. Rates,
cache ratios and mean latency are not added or averaged across resources without
valid denominators; inspect them in the individual-resource view. Daily token
totals require paired input/output observations in native `Count` units.
Billing currencies remain separate, negative adjustments are retained, and
billing records/deployments retain subscription/resource provenance. Costs remain
month-to-date while daily usage follows the selected 7/30/60-day period.

`GET /api/azure/aggregate` accepts optional `subscription` and `days` (7/30/60).
`GET /api/azure/aggregate-trend` also accepts `window=1h|24h` and always uses `PT1M`.
Both require the private portal and delegated Azure session. Tenant identity comes
only from that session; foreign subscriptions, client tenant/role/resource
overrides, unknown filters and repeated filters are rejected. Existing
resource-level routes remain unchanged.

Each aggregation freezes its requested time boundary before discovery and reuses
the canonical resource readers. It does not claim atomic Azure ingestion.
Subscription discovery runs at most four reads at once; resource reads at most
two. Interactive totals are limited to 50 subscriptions and 100 discovered AI
resources; exceeding either limit returns an explicit error asking you to narrow
scope, never a silently truncated total. The membership fingerprint prevents
retaining failed-source observations from a different discovered resource set.

The primary chart always uses native `PT1M` observations. Its upper-right viewing
window selects the last 1 hour (default, 60 points) or last 24 hours (1,440 points).
Both are rolling windows of completed minutes, not Hong Kong calendar periods.
Available metrics with observations are selected first; zero
counts as an observation. Unsupported token metrics stay in collapsed source
diagnostics rather than replacing available calls, errors or success-rate plots.
Flat zero series still have axes, a line and observation markers.

Changing the viewing window reads that window immediately, even while automatic
updates are paused, without changing the one-minute grain. Scope selection
also performs one initial chart read. Window changes cancel obsolete browser
requests and clear other-window data; they preserve the enabled/paused control.
The selected window stays stable during refresh. Billing charts remain daily
and are never resampled into minute/hour token usage or costs.

Every minute slot has a marker. Numeric observations, including real zero, use
filled markers. Missing minutes use hollow markers on a separate missing-data
lane and break the numeric line; they are never plotted or summed as zero.
The timeline scrolls horizontally so all 1,440 individual minutes remain
inspectable. Refresh follows the latest minute only while the user is already
at the right edge; browsing historical minutes is not interrupted.

The selected-window summary shows the source's native unit and observed-minute
coverage. `Total` metrics sum observed minutes; `Average` metrics show the
unweighted mean of observed minute averages, not a weighted global success rate
or percentile. Partial coverage is labelled explicitly. A countdown isolated
from the chart avoids rerendering 1,440 markers and detail rows every second.

After the tenant inventory loads or the selected scope changes, automatic updates
start with one immediate dashboard
and selected-window read, then attempt a cycle every `60000` milliseconds,
independently of the viewing window. The bilingual Stop/Start button pauses or
resumes updates. Only this running/paused preference is saved in browser local
storage; no observations or credentials are persisted there. A slow cycle skips
ticks instead of overlapping or queuing catch-up requests. Manual refresh reads
both the daily dashboard and selected chart even while automatic updates are paused.

Stop clears the timer and aborts active browser fetches. Late results are ignored.
Changing directory, subscription, resource, usage window or session, signing out,
leaving the page and unmounting also stop/reset active requests and clear mismatched
observations. The running/paused preference survives resource and window
changes; a newly selected scope never reuses another scope's observations.
Successful observations can remain visible while paused. Failed
reads retain previous successful data for the same scope and minute window, visibly marked stale;
failed Monitor sources retain their original observation window and last
successful query time. Authentication expiry clears private observations and
requires sign-in again. Query time, latest bucket start and completed-bucket age
are shown separately. Bucket age is not a measured ingestion delay; Azure Monitor
does not provide an ingestion timestamp here and can report late observations.

Monitor axes, point tooltips, observation details, query times and refresh history
use `Asia/Hong_Kong` (HKT, UTC+8), regardless of the browser's timezone. A live
countdown shows the next scheduled attempt. The latest eight responses show query
outcomes, observed-point counts, added/revised observations and response duration.
Point details open newest-first and compare the same timestamp against the last
accepted response: real zeros are observations, a filled gap is new, and a changed
existing value is a revision. The initial read establishes a baseline rather than
claiming new traffic. Failed reads do not become successful zero-change updates.
History is held only in page memory and cleared when scope changes or access ends.

Display conversion does not re-bin Azure's native data. Daily `P1D` buckets still
begin at 00:00 UTC (08:00 HKT), not Hong Kong midnight, and the partial current day
is labelled accordingly. Raw API/export timestamps remain UTC. Billing ledger
dates retain their explicitly labelled UTC accounting dates.

`GET /api/azure/trend` accepts exactly one `subscription`, `resource`, `interval`,
optional `days` (7, 30 or 60; default 30), and optional `window` (`1h` or `24h`;
default `1h`, accepted only with `PT1M`). Interval is required. Native hour/day
API grains remain supported for existing clients but are not the primary chart's
viewing-window controls:

| Interval | Native query and returned window |
|----------|----------------------------------|
| `PT1M` | `window=1h`: 60 completed minutes; `window=24h`: 1,440 completed minutes; exclusive `to` |
| `PT1H` | 24 completed UTC hours; 24 aligned slots; exclusive `to` |
| `P1D` | Selected UTC calendar days through query time (second precision); 7/30/60 slots; `currentDayPartial: true`, matching the daily dashboard |

It uses `AutoAdjustTimegrain=false` and validates the exact returned interval,
UTC grain alignment, window, aggregation, duplicates and null gaps with the
shared parser. Definitions must advertise the requested native grain.
The response has `mode: "azure-trend"` and `sources[].samples` containing
`{ time, value }`, where time is an ISO UTC bucket start and missing values are
null. `observedPoints` counts non-null values, including zero. A partial daily
bucket has no completed-bucket age, so its `observationLagSeconds` is null.
The shared reader is `trend(token, subscription, resource, interval, days)`.

`GET /api/azure/minute` uses the existing portal gate and delegated Entra session.
Its only query parameters are one `subscription` GUID and one Foundry/OpenAI
`resource` ID in that subscription. Missing, repeated, unknown, nested or
cross-subscription filters are rejected. The backend verifies current account
access before reading paginated metric definitions and supported metrics, with
at most four concurrent Monitor reads. It neither grants RBAC nor uses Fabric.

The response contains `mode: "azure-minute"`, the session `tenantId`, resource,
`queriedAt`, a UTC `period` (`interval: "PT1M"`, `minutes: 60`, exclusive `to`),
and independent `sources`. This legacy endpoint and `.minute()` remain
backward-compatible and always request PT1M. Metric sources include name, unit, aggregation,
status, query time, `samples: [{ time, value }]`, `observedMinutes`,
`latestObservation` and `observationLagSeconds` (completed-bucket age).
The query ends at the current UTC minute boundary, excluding the current
incomplete minute. Supported successful series have exactly 60 slots; gaps are
`null`, not zero. Definitions must advertise PT1M and the required aggregation.
The parser rejects changed intervals, off-grain/out-of-window or duplicate
timestamps, dimensioned series and unexpected aggregations. Average summaries
are unweighted means of observed minute averages, not global p95 or weighted
ratios. Unsupported, forbidden, throttled, empty and unavailable sources remain
explicit. AIServices may expose only generic calls, errors and success rate;
none is relabeled as token usage. No minute costs are estimated, no daily
billing is spread into minute buckets, and no server scheduler or Fabric
collection/writes are added. The existing daily overview and MTD cost query
remain independent and unchanged.

Every source exposes provider, resource scope, exact API/metric/aggregation,
time window, query time, last observation where supplied, and access/data state.
Query time is not presented as ingestion freshness. Missing metrics, denied
permissions, throttling and unavailable upstream data are visible independently.
Pagination only follows the original ARM origin/path; retries and fan-out are
bounded. Private APIs never substitute Demo. No prompts, outputs or unrelated
partner/business records are ingested, logged into the dashboard or exported.

`npm test` uses signed OAuth/Fabric fixtures and simulated ARM/Monitor/billing
responses. Browser Live tests use intercepted authenticated fixtures, not real
company accounts. Successful fixture tests do not verify real-account consent.
Public HTTPS, anonymous rejection and the Microsoft login redirect must also be
verified after deployment; an actual user must complete sign-in/MFA to verify
their tenant's consent and delegated data access.

Targeted local validation for billing charts and minute updates:

```powershell
node --test test\azure.test.js test\minute.test.js test\billing-trends.test.js
npx playwright test live.spec.js
npm run build
npm run check
```

Node tests simulate ARM pagination, native PT1M/PT1H/P1D requests, strict parsing, source
failures, signed billing adjustments, filter validation and authorization gates.
Live browser tests use intercepted authenticated fixtures and a controlled clock
to verify immediate reads, the exact 60-second boundary, non-overlap, aborts,
late-response suppression, scope resets, expiry, logout and bilingual layouts.
Native-grain browser regressions reproduce unsupported Input tokens appearing
before observed service metrics, verify the default daily plot and flat real-zero
minute/hour charts, and exercise grain changes while paused, updating or failing.
They do not access real Azure/Fabric accounts or prove real-user consent,
ingestion freshness or production authorization.

## Connect private Fabric data

Use a separate Entra SPA/API registration. Set the server-side variables in
`.env.example` through a protected systemd environment file; the server does not
load `.env` automatically. Never place secrets in the browser or built assets.

Expose the delegated `usage.read` API scope and optional `Usage.Reader` and
`Usage.Admin` application roles. Require v2 access tokens; configure
`ENTRA_API_AUDIENCE` to the API application client ID, and `ENTRA_API_SCOPE` to
the full delegated scope URI. Set `ENTRA_CLIENT_ID` to the SPA client ID.
Register the exact HTTPS redirect URI with a trailing slash.

The backend validates signature, issuer, audience, expiration, tenant and scope.
The browser stores access credentials in session memory/cache, not local storage.
Readers see only records where `app_owner_object_id` matches their token `oid`.
Only an Entra-issued `Usage.Admin` role permits tenant-wide visibility.
Client filters cannot change the tenant, owner or admin authorization scope.
Grant admin roles narrowly; no browser-provided role values are trusted.

The SQL reader uses DefaultAzureCredential and TLS certificate validation.
Grant the service identity read access to the Lakehouse SQL endpoint, and the
necessary Fabric item/workspace access. The API expects `dbo.ai_usage_daily`.
Use the default non-schema Lakehouse table mapping or expose a compatible view
under `dbo` when using schema-enabled Lakehouses.

Run `fabric/schema.spark.sql` in a Fabric Spark notebook attached to the target
Lakehouse. The SQL analytics endpoint cannot create Delta tables. Configure your
Fabric pipeline to ingest APIM/Application Insights/Log Analytics exports and
join application ownership, environment, budget and model-price metadata.
Deduplicate by tenant, application, model and UTC date before Delta MERGE.
Populate `ingested_at` with the real ingestion time. Do not store raw prompts,
outputs, keys or personal message content in this analytical table.

The pipeline must supply input tokens including cached tokens, cached tokens as
a subset, output tokens, request/error/throttle counts and USD estimated cost.
Daily p95 comes from request-level latency percentiles, not averaged request
duration. Derive smaller-model eligibility from a quality benchmark or reviewed
workload tag, not token volume alone. Missing optional policy inputs must remain
NULL so the portal can identify insufficient scoring coverage.

The API reads the latest 90 days, caps results at 50,000 records, parameterizes
identity scope and validates measure bounds. Invalid data and connection errors
return failure; real mode never substitutes Demo. Data freshness uses persisted
ingestion timestamps, not the request timestamp.

## Customer alert policies and Fabric storage

The Azure Live page includes a bilingual alert center with customer-owned policy
creation, editing, pause/resume, deletion, current-window previews and private
event/audit history. Previews use the signed-in user's delegated Azure access;
they never save policies or send notifications. Missing Fabric configuration
disables saving explicitly, without using browser storage or Demo records.

Create and edit requests write the actual policy to `dbo.alert_rules` and
its audit event to `dbo.alert_events` in one serializable transaction.
In v1.5.6, the transaction reads the policy back with the authenticated
tenant/owner/ID predicates and verifies its complete JSON, version and enabled
flag before commit. The API returns that SQL-read document, not the submitted
browser object. A failed/mismatched readback or audit rolls back and returns
an error; an HTTP 409 conflict never overwrites a newer version or marks a
healthy database unavailable. Reloading uses a new SQL connection, not a local
policy copy. Existing API response shapes remain unchanged.

The save contract is `POST /api/azure/alerts` for a new policy and
`PUT /api/azure/alerts/:id` with the current `version` for an edit.
Tenant/owner identity cannot be supplied by the browser. Editing rechecks
delegated Azure access to the resource and requires the local `alerts.edit`
permission. A working configuration page, Demo or TCP 1433 check does not
enable this operation without the approved Fabric runtime identity.

Supported policies are absolute rolling-window thresholds, seven-day historical
spikes, cumulative local-time intervals (including overnight and DST), daily
reported cost and monthly reported budget limits. Threshold comparisons are
strictly greater-than. Spike policies require seven complete same-UTC-time
historical windows and a minimum 1,000 tokens or requests. Usage windows use
completed five-minute buckets with a ten-minute ingestion allowance. A selected
resource must support those metrics; generic calls are never substituted.
Missing buckets make evaluation unavailable. Cached input is not added twice.
Cost policies retain native currency, include adjustments and use UTC billing
periods; delayed or absent billing is not zero. Cost policies use one observation
per threshold decision rather than configurable consecutive billing checks.

Configure a writable **SQL Database in Fabric**, not the read-only Lakehouse SQL
analytics endpoint, with `ALERT_SQL_SERVER`, `ALERT_SQL_DATABASE` and
`ALERT_TENANT_ID`. The configured backend identity needs the necessary Fabric item
and SQL permissions. Initialize `fabric/alerts.sql` using a deployment identity;
the runtime identity does not need schema-creation permissions. Apply only the
13 object permissions listed in
[runtime-grants.sql](./deployment/fabric/runtime-grants.sql), not CRUD on every
table. Configuration mode adds five separate permissions, for 18 total.

SQL authentication and customer ownership are separate. `ALERT_TENANT_ID`
continues to restrict customer policies and Azure monitoring; do not change it
to the SQL hosting directory. For SQL certificate authentication, configure
`ALERT_SQL_AUTH_TENANT_ID`, `ALERT_SQL_CLIENT_ID` and
`ALERT_SQL_CERTIFICATE_PATH`. The PEM file contains the certificate and private
key and must remain outside releases with service-only read access.

Monitoring uses its own `ALERT_MONITOR_CLIENT_ID` and
`ALERT_MONITOR_CERTIFICATE_PATH`, authenticated in `ALERT_TENANT_ID`.
Without a certificate, production uses only a managed identity, optionally
selected by that component's client ID; it never falls back to CLI credentials
or unrelated global service-principal settings. Local development retains
tenant-scoped `DefaultAzureCredential`. These settings configure authentication,
not Entra consent, SQL grants or Azure resource permissions.

Fabric holds policies, durable incident state, in-app notifications, policy audit
events, evaluation logs and five-minute observations. Evaluation logs and raw
observations have 35-day per-rule retention; policy audit events are retained.
SQL SUM/COUNT calculates live monitoring window totals and baseline coverage on
Fabric compute. SQL Database's OneLake replication supplies analytical storage.
The Spark notebook archives policy versions, audit events and evaluations into
three Lakehouse Delta history tables and derives a fourth consumption-window
table. It preserves tenant/owner identifiers, merges history by stable keys and
does not sum overlapping evaluation windows into fabricated daily consumption.
Fabric SQL row predicates and API checks restrict customer access by the trusted
Entra tenant and object ID. The backend service identity is a trusted data-plane
identity, not an unrestricted SQL interface exposed to browsers.

The background worker runs every five minutes only when
`ALERT_MONITOR_ENABLED=true`; it does not depend on a browser or an eight-hour
login session. Its identity separately requires Azure Monitor read permissions
on approved AI resources and Cost Management read access when cost rules are
enabled. Creating a policy does not grant those permissions. No such grants,
trial activation, paid capacity purchase or model calls happen automatically.
Monitor failures remain visible as insufficient data, never as healthy results.
Consecutive checks reset across missing observations and monitoring gaps.
Serializable SQL transactions and source-window deduplication protect event
creation across concurrent workers. Policy updates use optimistic versions.
Notifications are currently in-app only; email and Teams are not connected.

Use the approved tenant's interactive Azure CLI login, then discover existing
capacity and provision only into an explicitly approved active F4/Trial:

```powershell
az login --tenant 16b3c013-d300-468d-ac64-7eda0820b6d3 --allow-no-subscriptions
npm run fabric:discover
npm run fabric:provision -- <approved-capacity-id>
# Set the writable SQL endpoint and identity through protected configuration.
npm run fabric:initialize
```

Set `ALERT_TENANT_ID` to your approved tenant before discovery or provisioning
when it differs from the default tenant. Schema initialization also explicitly
uses the Azure CLI identity in this tenant, not the web runtime identity.
Supported existing trial SKU identifiers
are `FT1`, `FTL4` and `FTL64`; paid `F64` is not accepted. The setup utility can
assign an existing unassigned dedicated workspace to the explicitly selected
capacity and waits for verified assignment before creating items. It refuses to
move a workspace that already uses another capacity and never purchases capacity.

Provisioning reuses uniquely named existing items or creates the dedicated
`AI-Consumption-Control-Tower` workspace, `AIControlTower` SQL Database and
`ai_consumption_history` Lakehouse. It refuses to move an existing workspace to
another capacity. It never buys capacity or starts a trial. An eligible trial
must already be activated in the Fabric portal. API consent, tenant settings and
workspace/item permissions still apply. Trial expiry requires an explicit
continuation or migration decision; no automatic paid conversion is configured.

## Fabric-first content and actual Azure collection

The new dedicated workspace is
[AI-Consumption-Control-Tower-Live](https://msit.powerbi.com/groups/6c3b0e5a-5efe-4ccd-854d-bd0039e7f87b/list).
It uses the existing user-owned FTL64 Trial, not a purchased F2/F4 capacity.
It contains SQL Database `5e2c478f-f1ea-410e-aee7-c5e93064846b` and Lakehouse
`20743214-7a54-436a-92a4-fdd2a2815ca3`. The earlier workspace and its Spark
schedule remain unchanged; that schedule does not process this new workspace.

Fabric SQL is the durable store for alert rules, events, observations,
evaluations, published demo content and administratively collected real usage.
No alternative persistent application database is introduced. OAuth sessions
remain temporary backend memory; browser language/theme preferences are not
business data.

`portal_demo_content` contains only public synthetic content: 540 daily usage
records, four scenario policies, bilingual explanations and response playbooks. The administrative
publisher reads the actual SQL document back and produces a hash-validated,
read-only `demo-snapshot.json` serving artifact outside the static directory.
The Demo APIs disclose `fabric_published_snapshot`, publication time and
`runtimeConnection: false`. The serving artifact is not a live SQL connection.
Invalid publications fail startup; missing publications are explicitly labeled
local development fixtures, never claimed as Fabric data.

```powershell
# Use the existing authorized Fabric administrator CLI context.
$env:FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID = '<authorized-fabric-cli-account-id>'
node publish-demo.js --seed
# Add missing response playbooks to an existing document without replacing
# usage rows, policies, unrelated fields or existing authored playbooks.
# The update uses a byte-exact optimistic concurrency check and SQL readback.
node publish-demo.js --upgrade-playbooks
# Subsequent publication reads the existing document; it does not overwrite it.
node publish-demo.js
```

`FABRIC_PUBLISH_AZURE_CLI_ACCOUNT_ID` binds the publisher to an existing
authorized CLI account without changing the workstation's global selection.
For routine readback/publication, run only `node publish-demo.js`, with
neither mutation flag. The
[existing website data publication method](./deployment/fabric/README.md#existing-website-data-publication-method)
separates this public synthetic artifact path from direct Azure Live APIs
and an authenticated continuous VM SQL connection.

The Demo alert center demonstrates rolling thresholds, seven-day spikes,
overnight schedules and monthly budgets. Visitors can preview thresholds,
windows and missing observations with the production evaluator. Their changes
are not persisted and no notification or workload change occurs.

Open `?view=alerts` to start a customer walkthrough. Each scenario includes a
guided normal-to-firing-to-reminder-to-recovery replay generated by the shared
production evaluator and state machine. Trigger a simulated in-app notification,
acknowledge it, complete the scenario-specific response checklist, and simulate
recovery. Acknowledgment does not clear a breach or suppress its reminders.
Resetting or switching scenarios clears browser-only walkthrough progress.

The replay uses consistent synthetic five-minute observations. Rolling alerts
recover only after a complete lower-usage window. The overnight example clears
when the monitored interval ends, not because accumulated usage falls.
The budget example explicitly simulates an approved HKD 2,000 to HKD 3,000 budget
revision while reported spend stays HKD 2,500; it claims no saving or refund.
Virtual timestamps compress elapsed time; no real waiting or external delivery
occurs. Response owners and recommendations come from the Fabric publication.

`collect-fabric.js` reads both AI accounts in the explicitly scoped source
subscription using the existing default Azure CLI identity, then uses the
separate approved Fabric administrator context to write private
`portal_live_observations`. It stores tenant, owner, resource, collection ID,
timestamp and provenance with the observation. It is an administrative one-time
collection, not an unattended worker. No real financial payload is exported to
local files, bundled with the website or exposed in public Demo.

```powershell
$env:FABRIC_ADMIN_AZURE_CONFIG_DIR = '<existing protected Fabric CLI directory>'
node collect-fabric.js
```

Both discovered AIServices accounts expose generic service metrics but not the
requested Monitor input/output token metrics. The active account has actual
Consumption usage-details records; the other account has no billing records
in the checked period. No existing diagnostic settings, App Insights or Log
Analytics workspace were found in that source subscription.

The Live page now displays actual billing meter quantities, exact resource-ID
matching and native-currency line costs. Token equivalents are derived only
when the meter label explicitly states `1K Tokens` or `1M Tokens`; opaque
provider unit codes are not interpreted as multipliers. Input, cached input
and output meters remain separate. Billing quantities can lag or be adjusted;
they never fill gaps in the Azure Monitor token series. Available service
metrics are prioritized; unavailable metrics remain inspectable with reasons.
The service-success KPI is not an application health score.

Create the executable analysis notebook after initializing the SQL tables:

```powershell
node setup-fabric.js analysis <workspace-id>
node setup-fabric.js run-analysis <workspace-id> <notebook-id>
node setup-fabric.js analysis-status <workspace-id> <notebook-id> <job-id>
node setup-fabric.js schedule-analysis <workspace-id> <notebook-id> <UTC-expiry>
```

Analysis reads the actual SQL Database Delta replicas in OneLake and writes
`control_tower_alert_rules_history`, `control_tower_alert_events_history`,
`control_tower_alert_evaluations_history` and
`control_tower_consumption_windows` under the dedicated Lakehouse's tables path.
Existing notebook definitions are reused, not overwritten. Job status includes
`properties.exitValue` with source counts, archive counts and `data_status`.
An empty evaluation source returns `no_data`, not a successful consumption claim.
No local Python environment is needed: the notebook uses Fabric's managed Spark,
Delta and NotebookUtils runtime.

Scheduling explicitly enables a 30-minute Fabric-managed, user-owned job with
a required expiry within 30 days. It does not replace existing schedule settings
or extend their expiry. It archives and analyzes available SQL records; it is
not the five-minute Azure collection/alert worker and cannot replace that
worker's runtime permissions.

The API rejects anonymous access, cross-tenant storage access and cross-origin
policy mutations. Creating or editing a rule rechecks delegated Azure access to
its selected resource. Most tests use injected fixtures. The opt-in real SQL
integration test creates only disabled, clearly named fixture policies, checks
tenant/owner boundaries, optimistic updates, audit and exact SQL aggregation,
and removes its policies in `finally`. Its retained audit records are fixtures,
not actual Azure consumption:

```powershell
$env:FABRIC_SQL_INTEGRATION_TESTS = '1'
# Configure ALERT_TENANT_ID, ALERT_SQL_SERVER and ALERT_SQL_DATABASE.
# Use an authorized Azure CLI login for this administrative integration check.
node --test test\alert-store.integration.test.js
```

Cloud-side verification has passed real SQL CRUD/isolation and a completed
Spark run with all four Delta outputs. The initial Spark run archived six
fixture audit records and correctly reported zero evaluation/consumption rows.
One-time actual Azure collection into the new workspace has passed.
Unattended production ingestion and alerting remain blocked by runtime identity
authorization. The Microsoft tenant requires a valid Service Management
Reference for new application registration and rejected direct provisioning of
the existing external portal application's enterprise identity with the current
delegated permissions. These policies were not bypassed. Supply an approved
runtime identity and least-privilege data access before enabling production
storage or monitoring; do not copy interactive CLI caches to the server or
change the accepted customer tenant merely to match the SQL hosting directory.

## Deployment and rollback

Reuse the repository's Ubuntu VM, Caddy and systemd architecture.
This portal uses an independent port, release directory, environment file and
service. Existing applications and databases must remain untouched.

The deployed service is `ai-consumption-control-tower.service`, with releases
under `/var/www/ai-token-health-portal/releases`, a `current` release symlink and
the root-only environment file `/etc/ai-consumption-control-tower.env`.
An isolated Node.js 22 runtime leaves the shared VM's Node.js 18 unchanged.
Timestamped rollback backups are under
`/var/backups/ai-consumption-control-tower/`.

The deployment script accepts a staged release containing only this portal's
explicit application files and built assets. It installs an isolated Node.js 22
runtime, validates source scripts and Caddy, retains timestamped Caddy/service
backups and activates a release via symlink. Existing environment configuration
is preserved. Rollback uses the previous symlink and saved Caddy/service files.

For an existing installation with unchanged dependencies, `publish-live.sh`
clones the inspected remote release and overlays only the requested backend,
tests, documentation and built assets. It checks baseline file hashes before
activation, preserves the isolated runtime and older hashed assets, and retains
a root-only environment backup. Caddy and systemd definitions are not modified.
It validates the certificate/key pair, source syntax, Bash syntax, regression
tests, service health, anonymous rejection and login redirect before success.

Keep space for the complete candidate plus a 512 MiB reserve, and recheck the
reserve before activation. Backend activation restarts in-memory authentication
sessions.

For frontend-only changes with unchanged backend and dependencies, keep the
running service and authenticated sessions intact. Stage the new Live HTML and
additive hashed assets for Live-only changes. Shared style changes must include
each affected Demo, Login and Live entry. Verify the inspected release checksums
and retain a root-only backup of every affected entry and task-scoped README.
Validate all asset references and script syntax before atomically replacing the
affected entries, last. Preserve unrelated HTML content, unaffected entries,
older assets and all runtime configuration. Verify
public HTTPS asset bytes, unchanged process identity, health and private API
rejection. On failure, restore only entries still matching the attempted update;
never overwrite an external change during rollback.

At the time of development, the requested hostname
`ai-finops-charlesdeng.eastasia.cloudapp.azure.com` has no DNS record. Existing
Azure public IP DNS labels belong to other sites and must not be renamed.
A new public IP attachment requires separate approval before provisioning.
No Fabric F2 capacity is created without approval and connection details.

`BASE_PATH=/ai-finops` supports an independent route on the existing main host.
For the standalone hostname, leave `BASE_PATH` empty or configure Caddy to
rewrite its requests to the prefix. Deployment must verify public HTTPS, service
health, private API rejection and preservation of existing sites.

`/healthz` reports application readiness and the last attempted private
connection status (`not_configured`, `not_checked`, `connected`, `unavailable`).
An HTTP 200 Demo health response does not imply Fabric database health.

## Verification boundaries

Unit/API tests cover MTD math, exact score boundaries and weights, all filters,
missing data, non-overlapping savings, app-specific assistant evidence,
signed/expired/wrong-audience/wrong-tenant fixture tokens, owner-scope propagation
and Fabric outages. Browser tests cover navigation, drill-down, assistant,
language, themes, export and mobile overflow.

Web authorization tests use locally signed fixtures, not real Entra accounts.
Fabric reader unit tests use injected fixtures; the separate opt-in store test
has also passed against the actual writable SQL Database. SQL owner isolation
uses controlled identity fixtures and does not establish real-account web
authorization. Production readiness still requires real user/admin web checks,
the runtime identity's SQL connection, actual Azure ingestion reconciliation
and live service/database verification.


## Homepage delivery update (2026-11-17)

The public provider homepage and retained login offer an in-page company
application dialog. Every personalized installer remains pending administrator
approval. No production fixture applications are created by deployment.
The three proposal PDFs require an explicit English/Traditional/Simplified
document-language choice. Brochures do not grant software download approval.
All application UI supports persisted English, Traditional and Simplified
Chinese selection. Names, credentials and original diagnostics are preserved.

The minute chart defaults to native input plus output Token consumption,
paired within each resource and time bucket before scope aggregation.
Requests/service calls never substitute for missing Tokens. Genuine zeros
remain zeros, while absent/unsupported Token observations remain gaps.
Provider accounts and review records use the separate protected SQLite store;
Fabric remains separately configured. The existing Azure/Caddy/runtime
configuration is preserved; backend deployment requires session reauthentication.


## Dashboard screenshot preview (2026-11-17)

The public homepage and login show four actual product screenshots using
synthetic Demo data only. English/Traditional/Simplified images load by selected
language through existing public JavaScript assets, with no broadened backend
asset policy. Rotation supports pause, navigation, enlargement, focus return,
hover/focus/hidden-tab pausing and reduced motion.
The proposal block directly follows the application CTA, with description above
download controls. Its document-language selection remains independent.
This frontend-only publication preserves the backend PID, active sessions,
database, Caddy and all protected runtime configuration.


## Compact proposal downloads (2026-11-17)

The public homepage and login cap the proposal-language selector at 220px rather
than stretching it across the card. The download button stays beside the selector
when space permits and wraps below on narrow screens. Description remains above
the controls, below the application CTA, with explicit language selection required.
This frontend-only publication preserves the backend PID, active sessions,
database, Caddy and all protected runtime configuration.


## Compact homepage cards and third-party notices (2026-11-17)

The application and proposal cards now share an equal-width, two-column row,
with 12px gaps and 16px card padding. They stack at mobile widths up to 640px
or when the containing column cannot fit two 240px cards. The document selector
remains capped at 220px and can shrink beside the PDF button.

The link now identifies third-party component notices, not an open-source
license for this private project. Its tooltip explicitly states that no
open-source project license is offered. Required dependency notices are retained
unchanged in English, Traditional Chinese and Simplified Chinese.

This frontend-only publication leaves the running backend, sessions, databases,
installer approvals, Caddy and protected runtime configuration unchanged.


## Immediate company delivery and signed online licenses (1.5.0)

Validated submissions immediately issue a private localized company ZIP and an
enabled license. Provider fleet editors can disable/re-enable a license and add
an evidence-request reason independently of download availability.
Customer executables require a signed renewal every 60 seconds with a 90-second
maximum lease, fresh challenges and a pinned issuer public key. Telemetry consent
is separate. Missing or disabled licenses lock protected APIs and the normal UI,
not Azure workloads or their billing. Old binaries require upgrade.
No provider credentials or state are included in generic public releases.


## Provider access logs (1.5.1)

The provider superadmin has /admin/?tab=visits for central-site HTTP page visits,
known-account sign-in results and bounded self-reported SPA navigation.
Records retain the latest 90 days, up to 20,000 entries, in separate private
access-events.sqlite storage beside the existing portal database.
Full passwords, cookies, tokens, unknown-account input, raw user agents,
referrers and arbitrary query strings are never stored. API polling and static
assets are excluded. Customer installations do not send visitor/employee IPs.
Geolocation uses an offline DB-IP City Lite snapshot, with attribution under
CC BY 4.0, not GPS. Missing/private-network locations are explicit. The optional
read-only RAM cache avoids using the shared VM disk; after reboot a missing
cache downloads the public monthly database into process memory, without IPs.
Logger failures are visible in health/Admin; valid authentication still works.


## Independent Azure Live minute refresh (2026-11-18)

Minute telemetry and daily usage/billing now have separate in-flight reads. A
slow daily response cannot block the next minute telemetry query, while each
source remains non-overlapping. Stop/scope changes cancel both independently.
The UI distinguishes in-progress, changed, unchanged, missing and failed source
observations and shows the latest reported minute separately from window totals.
Unsupported native Token telemetry stays unavailable. Available service calls
can be selected explicitly, never relabeled or silently substituted for Tokens.
This publication changes only frontend entries/assets and this deployment note.
It preserves the backend PID, active sessions, access logs, company licenses,
runtime configuration, existing release files and older hashed assets.


## Native Microsoft Foundry Project Tokens (1.5.2)

The project-aware Account API 2025-06-01 exposes allowProjectManagement, which
the old 2024 Account response can omit. Project inventory and native
AgentInputTokens / AgentOutputTokens are read with the signed-in user's existing
ARM permissions. Input/output pair within each Project and native bucket before
summing. Cached input is included already and is never added twice.
The named Foundry Project series and matching daily Project KPI/trend stay
separate from Account counters and billing, with explicit Project/resource
coverage. Unsupported Account Tokens can select real Project observations,
but explicit metric choices and Account permission/read failures are preserved.
Project usage is not all direct model traffic. No model calls, new telemetry
resources, diagnostic settings, paid test traffic or permission grants were made.
Daily strict queries send whole-second endpoints to match Azure normalization.
Existing company licenses, access logs, protected config and customer installer
v1.5.0 are unchanged.
