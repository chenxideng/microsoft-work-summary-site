---
title: Control Tower 1.5.4 Build and Installer Recipe
description: Recovered source provenance, pinned Linux compiler, preserved frontend assets and installer validation boundaries
ms.date: 2026-12-03
---

## Build and release boundaries

The customer installer and the existing production Node source release use
different deployment paths. Do not run the customer installer over the
production Node source installation. Build commands do not publish Git changes
or retrieve publishing credentials.

## Provenance and preserved behavior

`../source-provenance.json` records every hash from the verified live v1.5.2
release snapshot. Original backend modules, tests, demo resource, public
proposals, `fabric/alerts.sql` and `fabric/consumption-analysis.py` are the
feature source. The analysis Python resource now adds only the approved bounded
all-replica readiness preflight before history writes; its baseline/current
hashes are recorded. Original archive/math/ownership AST is regression-tested
unchanged. `../scaffold-provenance.json` identifies only generic
HTML/Vite/TypeScript/logo inputs from the older local scaffold; no older local
feature implementation was copied.

The live frontend's original source is incomplete: `types`, `alerts`,
`demo-alerts`, `portal-access` and other original entry source are absent.
`npm run build` must report that gap, not substitute guessed components.
Its generic Vite scaffold writes only to `out/frontend-check`, never `dist`.
`npm run verify:frontend` verifies every unchanged public live asset. The
installer recipe requires the explicit `--frontend=verified-live` mode and
records frontend-source-build validation as false. No minified JavaScript or
original SEA is reconstructed/decompiled.

## Pinned tools and development validation

Required build-only dependencies are pinned in `package-lock.json`:
Node **22.23.4**, esbuild **0.25.12**, bytenode **2.1.0**, postject
**1.0.0-alpha.6**. They are installed only in the task's candidate directory.
Only esbuild/Node lifecycle scripts are locally approved at their exact
versions. Do not install shared/global Node or change production tooling.

```powershell
npm ci --no-audit --no-fund
npm run check
npm test
npm run test:installer
npm run build
npm run verify:frontend
npm run build:backend
```

The source frontend build currently remains blocked by the missing feature
source. It is independent of producing the Node backend bundle and preserving
the hash-verified live frontend.

## Linux-x64 SEA compilation

V8 bytecode must be generated and loaded by the matching Linux-x64 Node
22.23.4 binary. Use only the approved task-scoped QA home directory; existing
WSL is unavailable and must not be installed. Windows may prepare the backend
bundle; Linux performs bytecode generation, SEA preparation/injection and
actual executable validation.

With the pinned Node binary and task-local dependencies:

```bash
node installer/build-backend.js
node installer/build-release.js --frontend=verified-live --prepared-backend
node --test --test-reporter=spec test/sea-cli.test.js
```

`build-release.js` compiles the CommonJS backend into V8 bytecode with a
compiler-only fixed seed, embeds it as a SEA asset, bundles the small runtime
loader, and injects into the **same** pinned Node binary. Runtime randomness is
not fixed. The optional Electron compiler reference is external; Electron is
not installed or used.

The AST rewrite preserves each module's virtual source filename and relative
resource resolution. Imported `server.js` and `setup-fabric.js` main guards
must not execute provisioning/web startup. Only the compiled entry explicitly
starts the original web server when invoked without a command.

The package whitelist contains the executable, unchanged frontend/public/demo
resources, real Fabric SQL/Python resources, the generic installer, curated
deployment source/lock/docs/schema and license notices. It excludes backend
source/maps, auth caches, private credentials/keys, Terraform state/plans and
customer ZIP/bootstrap files. Tar order/mtime/ownership/modes and gzip header
are normalized. Repeat actual builds and compare SHA256 before claiming
byte-for-byte reproducibility.

Output: `out/v1.5.4/ai-consumption-control-tower-v1.5.4-linux-x64.run`.
`release.json`, `SHA256SUMS` and `build-result.json` record versions/hashes.
There is no invented Git source commit: the source snapshot is content-hashed.
The build writes `not-established-by-build` for deployment/runtime acceptance.
Building an executable does not authenticate a tenant identity or execute a
customer deployment. A packaging validation record may add separately dated
actual evidence, but must retain the difference between fixtures,
administrator-run provisioning and a real approved workload connection.

## Wrapper and installer reliability

The header has 51 lines; the payload starts at line 52. Checksum verification
runs in its own subshell and the installer is invoked using its absolute
extracted path **without changing caller CWD**. Relative company-bootstrap
arguments and the caller's stdin/TTY remain intact.
Before extraction, inventory rejects absolute/parent-traversal paths and
symlinks/hardlinks/special files. Extraction preserves `--no-same-owner`.
Cleanup accepts only the exact task-generated `/tmp/aict-wrapper.<8 alnum>`
directory and reports failure with a nonzero exit; it never silently ignores it.

HTTPS verification retains real hostname/certificate validation: no `-k` or
TLS bypass. Verification requests have 5-second connect, 15-second request,
and 90-second retry budgets (a final attempt can consume up to 15 additional
seconds). This is a tested reliability improvement, not a claimed reproduction
of a hairpin defect: the parent verified the original diagnostic command exit 0.

## Fabric deployment boundaries

See `deployment/fabric/README.md`, the versioned stdin schema and
`deployment/RUNTIME-SQL.md`. The post-provision command uses **admin** tokens
only on stdin, validates the explicitly supplied existing Trial/workspace/item
metadata and standard SQL port, initializes the unchanged alert schema and
creates/reuses the analysis notebook. New definitions include the bounded
600-second all-source-Delta readiness guard; existing authored definitions
are never silently overwritten. Run/status are separate
explicit commands; there is no automatic scheduling or business-data seed.

New provider company ZIPs include exactly whitelisted public
`fabric-deployment/` workstation files alongside the existing five private
root files. Terraform source/lock, PowerShell, README/runtime SQL/schema and
real SQL/Python resources are directly available after extraction. No
privileged copy from the `.run` or VM is required.

The v1.5.4 runtime connection command adds only the explicitly whitelisted
PowerShell/Bash helpers and runtime JSON schema. The CLI
`--fabric-runtime-check` validates the actual protected workload credential
and exact SQL permissions. Activation runs it as the systemd user, backs up
and atomically changes only known runtime environment keys, and rolls back
failed startup verification. The compiled customer release and the existing
production source-release architecture use the same check; neither consumes
administrator tokens or installs an operator CLI cache.

`database: "connected"` reports the admin schema connection, not runtime
identity readiness. Runtime SP item Read/group prerequisites and manual
client-ID SID/table grants are separate. The CLI never purchases capacity,
reassigns workspaces, enables tenant settings or grants global consent/RBAC.

Parent validation covers the curated Terraform source's real existing Trial
three-resource apply/idempotence. Full installed script invocation, runtime
certificate permissions and real Notebook execution need their own tests.
Final customer installation must use a freshly recreated QA VM so task-local
build tools or swap cannot hide customer prerequisites.
