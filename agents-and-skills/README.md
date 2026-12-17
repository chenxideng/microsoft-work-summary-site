---
title: Agents and Skills
description: Central source library and catalog for newly built agents and skills.
---

## Purpose

Keep newly built agents and skills together in this repository. Existing agents,
skills, and their runtime locations remain unchanged. This library starts empty;
it does not import existing assets.

## Structure

| Location                  | Contents                                      |
| ------------------------- | --------------------------------------------- |
| [agents](./agents/)        | Agent definitions and supporting source files |
| [skills](./skills/)        | Skill packages and supporting source files    |

Use lowercase kebab-case names. Keep one package per folder:

```text
agents-and-skills/
  README.md
  agents/
    README.md
    <agent-name>/
      README.md
      <agent-name>.agent.md
  skills/
    README.md
    <skill-name>/
      SKILL.md
      scripts/
      references/
      assets/
```

Only create supporting folders when needed.

## Adding and maintaining packages

1. Put each new agent or skill in its matching category folder.
2. Document its purpose, supported host, setup, dependencies, permissions, usage,
   validation steps, and limitations in the package.
3. Add a relative link to the package in the matching category catalog.
4. Validate the package on its intended host before marking it ready.
5. Keep later source changes in this library and use Git history for versioning.
6. Publish only the intended package changes after authorization.

Record whether a package is draft, ready, or deprecated. For deprecated packages,
link to the replacement when one exists.

## Installation and safety

This folder is a source library, not an automatic installation location. Copilot
and other agent hosts do not automatically discover packages here.
Each package must document any required installation or synchronization into its
host's supported runtime location, such as a workspace's `.github/agents/` or
`.github/skills/`. Keep installed copies synchronized with the library source.

Do not store credentials, tokens, `.env` files, private business data, generated
reports, runtime logs, or dependency directories in this library. Use sanitized
examples and document required environment-variable names without their values.

Adding a package does not authorize running it, deploying a website, changing
business data, or publishing to external services.
