# Commands and handoff

Run commands in the **target package** containing its package.json. Set `HERO` to the absolute path of [hero.mjs](../scripts/hero.mjs) in the installed Skill. A different working directory also works with `--project /path/to/package`. Paths in CLI options and plans resolve from that package root. Use a new output directory for every run.

## Requirements

Use Node 22.12+ and a trusted local checkout. Analysis uses the package's TypeScript compiler. For builds use TypeScript 5, React 18 or 19, React DOM, the corresponding types, Vite and any CSS/plugins the feature needs. A package without a Vite config also needs `@vitejs/plugin-react`. Comparison additionally uses `playwright` or `@playwright/test` 1.48+ and Chromium. Use the project's package manager, for example `npm exec -- playwright install chromium` if Playwright is already installed. Set `CHROMIUM_PATH` for an existing browser. Doctor checks package resolution and browser paths. Only a real run checks launch and plugin compatibility.

```sh
node "$HERO" doctor
node "$HERO" discover --query "Temperature" --scope src --limit 5 --json
node "$HERO" inspect --entry src/components/calculators/ConversionCalculator.tsx
```

Search results include likely exports, props, JSX use sites and styles. Search is bounded to 2,000 source files, 512 KiB each, 16 MiB total. Narrow the scope in large projects. Direct references outside that scope may be missing. If text is translated at runtime, search by the translation key or export and inspect the caller. An explicit entry works without discovery. Blockers in the original graph can be diagnosed before supplying [adapters](adapters.md).

## Repeat a run

Save only applicable fields in a local JSON file. This example assumes the project's original server is already running on the indicated route. Use a disposable source or local test account. The source workflow really executes, including any saves.

```json
{
  "entry": "src/features/ThemeEditor.tsx",
  "export": "ThemeEditor",
  "adapter": "demo-adapters/Provider.tsx",
  "overrides": "demo-adapters/overrides.json",
  "sourceUrl": "http://127.0.0.1:5191/projects/public-project/editor",
  "scenario": "scenario.json"
}
```

```sh
node "$HERO" run --config playable.json --out playable-runs/review-1
node "$HERO" status --dir playable-runs/review-1
node "$HERO" serve --dir playable-runs/review-1
```

`serve` prints a loopback URL, checks recorded files first and exits on Ctrl+C. It accepts fresh build-only outputs with their unverified label. It refuses stale or failed results. Omit `out` for timestamped folders. CLI options override JSON values. For a static source, replace `sourceUrl` with `sourceDist` and optionally set `sourcePath` to a root-relative file, query or hash route beginning with `/`. The local static server has no SPA rewrite or API proxy. Use the source app's own preview URL for history routes. The demo is always served from its actual production build at a subpath.

Additional keys are `props`, `bindings`, `styles` (an ordered array of stylesheet paths), `portableConfig` and `timeoutMs` (default 30000 per side, maximum 120000). Command-line equivalents use kebab case, e.g. `--source-dist dist --scenario scenario.json`. Repeat `--styles` for each file. Omit both scenario and source for build-only mode. Use `--export default` for a default component.

## Evidence

- `original.json` describes the original entry. `analysis.json` describes the effective graph. `demo-manifest.json` lists explicit changes and the entry's build commands.
- `run.json` records status, stage, tracked inputs, dependency versions and artifact hashes. `comparison.json` contains observations, the first difference and runtime diagnostics for a [scenario](scenarios.md). Inspect the first failure before changing code. Fatal setup errors can happen before an output folder exists.
- `verified` covers the chosen workflow. `built-unverified` means only type checking and production build succeeded. `failed` records a failed stage. `status` also returns `stale` for changed recorded files, missing comparison evidence, a modified static source build or a changed demo. This check assumes trusted reports. It cannot attest to a live server, environment, newly added dependencies, all plugin inputs or the whole application.
- Exit 0 means command success, 1 means a negative check, stale result or missing match, 2 means setup or usage failure. Use `--json` for machine-readable results. Setup errors go to stderr.

## Share a single file

```sh
node "$HERO" export --dir playable-runs/review-1 --out handoff/editor.html --notices public-licenses.txt --json
```

Export requires a fresh verified run, one JavaScript entry, optional bundled CSS and no other assets or chunks. Export replays the recorded scenario against the combined page and compares results with the previously recorded original. It writes a new file only on success. It does not re-run saves against the source.

New runs include [MITNC-1.0](../LICENSE) for the generated Playable Hero code in `LICENSE.playable-hero` and in the page's `playable-hero-license` template. Keep the notice and Section 2 restrictions when sharing the wrapper. Use `--notices` to embed additional host and dependency notices in a separate template. Review the licenses of those components before sharing. Exporting an older build preserves its existing notices.

Check `transport` and `limitations`. If Chromium policy explicitly blocks local navigation, the check supplies the exact HTML as a single intercepted HTTP response. That fallback cannot verify file-origin behavior. Browser permissions, storage and system clipboard may vary. A size or compatibility issue can make the regular `dist/` the better handoff.

Only distribute the selected static build or HTML with appropriate notices. Check the asset budget, stylesheet order, keyboard, narrow layout, host isolation, and actual public data first. A sample iframe is in each run's README. Keep source, adapters, scenarios, build instructions and internal reports private unless explicitly reviewed for publication.
