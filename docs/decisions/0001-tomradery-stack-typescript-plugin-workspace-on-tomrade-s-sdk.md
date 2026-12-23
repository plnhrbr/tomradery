---
title: "Tomradery stack: TypeScript plugin workspace on Tomrade's SDK"
status: accepted
date: 2026-12-23
areas: ["language","framework","package manager","tests","lint","state management","routing","persistence","CI","deployment","repository layout"]
---

# Tomradery stack: TypeScript plugin workspace on Tomrade's SDK

## Context

The tomradery repository is an empty scaffold and every feature ticket waits on its bootstrap. The owner decided on 2026-12-23 that Tomradery lives inside Tomrade as plugins as far as possible, then delegated planning to Claude as Tomrade on duty. Claude made this choice under that delegation; the owner can overturn it.

## Decision

Language: TypeScript, ESM, Node 26. Package manager: pnpm 11 workspace. Plugin framework: @tomradex/plugin-sdk and @tomradex/plugin-cli ^0.2.33 from npm, in SDK mode, not full mode. Validation: zod 4. UI: plain TypeScript drawing SVG, no UI framework and no router. Tests: vitest, plus `tomrade-plugin test` and `tomrade-plugin check`. Lint: tsc --noEmit and ESLint with typescript-eslint. State: Tomrade's backlog is the source of truth; the plugin keeps only derived state and its own tables through ctx.db. CI: GitHub Actions on every pull request and push to main running build, typecheck, lint, test and plugin check, with no secrets. Deployment: a .tomrade-plugin package loaded from a folder or file; no server. Layout: packages/core (pure types and logic, no Tomrade imports), packages/plugin (the one Tomrade plugin, id plnhrbr/tomradery), packages/decider (one-byte decider library and CLI), tools/reviewer (Ergo review), docs/decisions. License: Apache-2.0, already in the repository.

## Alternatives considered

Go, to share code with Kubetorio: a Tomrade plugin must be JavaScript, and a JSON file is a sufficient contract between the two. React for the floor: the layout module is one drawing, so a framework adds weight without need. Several small plugins: one plugin is simpler to install, version and test until something needs to ship alone. Full-mode plugin: reaches more, but breaks on any Tomrade minor release and is labelled high risk.

## Consequences

The bootstrap runs without questions. Anything SDK mode cannot do becomes an upstream Tomrade ticket rather than a full-mode workaround. The counting house's workflow engine is a separate decision.
