---
title: Fresh SQL OneLake Mirroring Readiness
description: Wait for all required Delta replicas before analysis without fabricating data or hiding failures
ms.date: 2026-11-30
---

## Mirroring readiness

SQL table existence and an empty row count do not prove its OneLake Delta log
is ready. Fresh Fabric SQL replication is asynchronous. No fake rows should be
inserted to force readiness.

The included `fabric/consumption-analysis.py` preflights **all three required
source Delta tables** (`alert_rules`, `alert_events`, `alert_evaluations`) using
`DeltaTable.isDeltaTable` before any history write. It polls within a **600-second**
deadline, reports waiting/missing table names, and raises an actionable error
on timeout. Authorization/unexpected exceptions propagate. A timeout is not
an empty healthy dataset. Existing archive, ownership and metric logic is unchanged.

The compiled helper creates a new definition from this external resource only
when the named analysis Notebook is absent. Existing authored Notebooks are
reused, **never silently overwritten by name**. Updating an existing managed
Notebook requires a separate, explicitly approved operator action against its
exact workspace/Notebook ID. The parent may explicitly update/recreate only its
approved QA-managed Notebook to validate a fresh definition.

Run acceptance, schema initialization, mirror readiness, Notebook completion,
and runtime identity permissions are separate validation results. Do not claim
Notebook execution passed until the actual job completes successfully.
