---
title: Agent Catalog
description: Catalog and packaging conventions for newly built agents.
---

## Catalog

No agents have been added yet. Existing agents have not been moved.

When adding an agent, replace this empty-state paragraph with a table containing
its name (linked to its folder), purpose, supported host, and status
(draft, ready, or deprecated).

## Package requirements

* Keep each agent in its own lowercase kebab-case folder.
* For Copilot custom agents, use `<agent-name>.agent.md` and the host's supported
  frontmatter and instruction format.
* For other agent frameworks, keep the entry point, dependency manifest, and
  relevant tests in the package instead of forcing the Copilot format.
* Include a README with setup, invocation examples, required tools and permissions,
  configuration-variable names, validation steps, and known limitations.
* Document the runtime installation location and how to update installed copies.
* Reuse shared skills through explicit links and documented installation steps.

Follow the [library maintenance and safety rules](../README.md).
