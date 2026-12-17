---
title: Skill Catalog
description: Catalog and packaging conventions for newly built skills.
---

## Catalog

No skills have been added yet. Existing skills have not been moved.

When adding a skill, replace this empty-state paragraph with a table containing
its name (linked to its folder), purpose, supported host, and status
(draft, ready, or deprecated).

## Package requirements

* Keep each skill in its own lowercase kebab-case folder.
* Place `SKILL.md` at the package root, with the intended host's required
  frontmatter, trigger description, workflow, and safety boundaries.
* Include setup, invocation examples, dependencies, required permissions,
  configuration-variable names, validation steps, and limitations in `SKILL.md`
  or a linked package README.
* Add `scripts`, `references`, and `assets` folders only when needed.
* Keep file references relative so the skill remains portable.
* Document the runtime installation location and how to update installed copies.
* Verify the documented workflow and supporting scripts before marking it ready.

Follow the [library maintenance and safety rules](../README.md).
