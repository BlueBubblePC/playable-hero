# Playable Hero verification

## v0.4.0 license and distribution checks

On 2026-12-20 the local suite passed 55 tests and all gallery checks. The packaged Skill reproduced the selected SwiftCalc, DevCrate and theme editor workflows in Chromium. All 33 pinned SwiftCalc files kept their original hashes.

The [v0.4.0 Skill ZIP](https://github.com/BlueBubblePC/playable-hero/releases/download/v0.4.0/playable-hero-0.4.0-skill.zip) has SHA-256 `41a9a7d1065ec553093791c7ee6cd29b0c3aba9a220e6df0d6d4877c10e33305`. Its 26 files match the Skill directory, including the [MITNC-1.0 license](../LICENSE). Both released HTML demos carry that notice once, alongside their own dependency notices. The CSV demo also retains the DevCrate MIT license. Compare the downloads with [SHA256SUMS](https://github.com/BlueBubblePC/playable-hero/releases/download/v0.4.0/SHA256SUMS).

Chromium replayed both exports as single intercepted HTTP responses. The browser policy blocked direct `file:` navigation, so those checks leave double-click behavior unverified.

## Archived v0.3.0 results

The evidence files, artifact sizes and hashes below belong to the [v0.3.0 release](https://github.com/BlueBubblePC/playable-hero/releases/tag/v0.3.0).

Recorded on 2026-12-12 with Node 24.22.3, npm 11.19.1, Playwright 1.66.0 and Linux Chromium 156.0.8078.79. Each result covers one selected workflow. Reports preserve the temporary paths and loopback ports used for the checks. Those addresses have expired.

### Two independent projects

| Source | What the extractor reused | What the browser measured | Static size |
| --- | --- | --- | --- |
| [SwiftCalc](../evals/upstream/README.md) | Original unit converter, parent hook and Tailwind stylesheet | Seven displayed equations, selected units, amounts and grid layout | 807,700 bytes |
| [DevCrate](../evals/second/README.md) | Original CSV converter, parser and Tailwind stylesheet | Five results covering normal input, invalid input and round trips | 185,446 bytes |

[SwiftCalc evidence](evidence/swift-calc.json) includes the discovery result for “Temperature”, the JSX call at `src/App.tsx` line 124 and generated wiring. The original converter calculates values locally. It declares a required `calculate` callback, so the demo preserves the caller’s `useCalculator` hook. That hook also pulls in Math.js, which explains part of the bundle cost. The build deserves a size review before use on a landing page. All 33 pinned source files passed SHA-256 checks before and after the trial. A strict static origin reported a 404 for the original app’s absent calculator icon. The comparison uses Vite’s normal SPA preview semantics for the source. The original checkout is unchanged.

[DevCrate evidence](../evals/second/evidence/comparison.json) includes the exact multiline value and duplicate-column error. Its original page loads remote fonts. Its SPA transitions briefly replace the editor, so the [scenario](../evals/second/scenario.mjs) waits for the incoming view before typing. The [single-file replay](../evals/second/evidence/export.json) matched the source outputs. This was a separate manual field test at the pinned commit. The default CI job has no dependency on GitHub downloads of this app.

### A deliberately coupled fixture

[Theme workspace evidence](evidence/workspace.json) covers the original local GET/PUT service and the isolated editor. The [provider](../evals/workspace/demo-adapters/Provider.tsx) supplies public route and identity data. Only the [persistence module](../evals/workspace/demo-adapters/projects.ts) changes to in-memory storage. Both pages execute the original contrast calculation, validation and CSS exporter.

The [20-step scenario](../evals/workspace/scenario.json) recorded 12 outputs at 390 × 844. The check includes invalid input recovery, foreground color, 21.00:1 and 5.70:1 contrast, a 13px radius, save confirmation, restored defaults and a real 81-byte CSS download. The exported CSS has SHA-256 `36ef857eff3b535a13c860e1f4205d6caae1ca59be76207b8c38284674c88d7d`. Separate checks exercised restart during and after a save, horizontal overflow and an iframe whose parent could still make its own API request. The static build was 234,827 bytes.

### What can fail

- A hidden “Saved” label, a debounced backend call or a short success message later replaced by an error should fail. The verifier watches for 450 ms after a successful scenario and rechecks final JSON observations. Wait explicitly for longer operations.
- The Vite alias regression checks the emitted JavaScript for the selected adapter and the absence of the original marker. Type checking alone would miss a wrong runtime import.
- Changing the recorded source, configuration, generated entry or either static build, or removing the comparison report, makes the corresponding evidence stale. A live source URL requires a new comparison to detect changes on that server.
- The single-file test replays the same interactions with the exported bytes and no other HTTP resources. The local Chromium policy blocked `file:` navigation, so the recorded checks used a single intercepted HTTP response. They leave actual file-origin permissions and direct double-click behavior unverified.

### Reproduce

Follow [the development commands](../CONTRIBUTING.md). The packaged ZIP used for SwiftCalc and Theme workspace has SHA-256 `94d8ffbf6e56f29260180c899fd9d0c56ebdad27675ea06e64e469cbe3a6bd67`. `npm run test:extraction` unpacks it into a temporary directory with spaces outside the repository, checks the packaged bytes, launches the installed CLI, exercises both applications and modifies a temporary build to check stale evidence detection. Fresh reports appear under `artifacts/`. Result files contain local measurements and should be reviewed before sharing.

The local automated suite passed 54 tests, plus the separate gallery and extraction checks. GitHub Actions is configured for Node 22 and 24. These records reflect local execution only. Other browsers, all product flows, visual equivalence and backend guarantees have not been established.
