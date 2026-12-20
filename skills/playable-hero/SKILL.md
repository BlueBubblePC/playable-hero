---
name: playable-hero
description: Extract a working React feature from a local codebase into a standalone interactive demo, embedded playground or isolated reproduction. Use when someone wants to try a product flow without the full app, compare behavior or refresh a prior demo. 适用于从现有项目提取功能、制作可交互演示、隔离复现和回归验证。
license: LicenseRef-MITNC-1.0
---

# Playable Hero

Licensed under [MITNC-1.0](LICENSE). Preserve the license and its Section 2 restrictions when redistributing Playable Hero code. Keep host and third-party notices separate.

Start with what the visitor should be able to do. Reuse the actual component and the operations that give the feature its value. Supply a separate demo environment and compare observed results.

Treat `HERO` in the examples as the absolute path to [scripts/hero.mjs](scripts/hero.mjs) inside this installed Skill. Run from the target package root. All file arguments are relative to that package. Follow its instructions and package manager. Run commands yourself when available.

## Locate the feature

1. Extract one workflow from the request and existing tests. Name the inputs, the action and the observable output. If a feature name is all you have, search using a label in the UI or a likely export. Pick the smallest component that owns the useful result. Examine its actual caller.
2. Run the following from the target package. Inspect the tool versions, candidate usages, real props and style imports. For multilingual requests, search for text in the product's own language too.

```sh
node "$HERO" doctor
node "$HERO" discover --query "label from the UI" --json
node "$HERO" inspect --entry path/to/Feature.tsx
```

3. Check each flagged module and the exports its callers use. Preserve business logic, visual state, error handling and exports. For account data or temporary saves, supply explicit public samples and label what changed. If the core operation needs an unavailable service, report the precise missing dependency and any independently testable portion. Never present a recorded response as a new computation.

## Reuse the host wiring

Prefer the existing hook or callback. Use `bind` on the original JSX usage for a code preview. Review its effects before adding `--write`. If tracing is ambiguous, write the smallest typed `useDemoProps` for the actual caller. Use JSON for public literal values. Wrap required context in `DemoProvider`, expose `resetDemoState` for external stores, and map only the service modules that need replacement. See [adapters](references/adapters.md). Keep production files intact.

## Build and compare

Create a [workflow](references/scenarios.md) with an actual expected outcome. Exercise recovery, exports and reset where applicable. Use local test data on the source side. Then execute [the run command](references/commands.md) with the source URL or its static build and the scenario. Check the first differing observation and repair the boundary. Rerun into a fresh output. Avoid changing an assertion to hide a regression.

## Deliver

Use `status` to check recorded inputs before reusing evidence. A build-only result is unverified. Offer a local preview with `serve` or a portable HTML file with `export` for eligible verified builds. Check replay transport and disclose any limitation. Embed only the built page in a separate document or iframe. The demo guard affects its whole window. Distribute required notices with the result.

Report the original entry, which dependencies changed, exact checks run, remaining limits, and where to find the build and evidence. If the user wants a new prototype and has no existing component, use the [optional starters](references/starters.md) only when they match the goal. Label prototypes clearly.
