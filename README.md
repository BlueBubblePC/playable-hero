# Playable Hero

Turn a feature in a local React app into a working, shareable demo. Start with a label from the UI. Find the component and its callers, reuse the real implementation, supply any necessary sample data, then replay the same workflow against the original and the built page.

**[Download the Skill](https://github.com/BlueBubblePC/3/releases/download/v0.3.0/playable-hero-0.3.0-skill.zip)** · [Demo files and release notes](https://github.com/BlueBubblePC/3/releases/tag/v0.3.0) · [中文使用说明](README.zh-CN.md)

[Skill instructions](skills/playable-hero/SKILL.md) · [Field tests](docs/verification.md) · [MIT](LICENSE)

> “Let someone try our CSV importer without signing up. Keep the actual parser. Show what happens with duplicate column names. Give me a single HTML file I can send to a reviewer.”

This is useful for product trials, documentation, design review and isolated bug reports. A reviewer can change inputs, encounter a validation error, recover, and inspect the actual output. The Skill works from a local checkout. It needs a client-side operation that can run in the browser.

## Try it locally

Use Node 22.12 or newer. From the repository root run

```sh
npm ci
npm exec -- playwright install chromium
npm run try
```

If you already have Chromium, set `CHROMIUM_PATH` to its executable instead of installing a browser. On Linux a fresh environment may need `npm exec -- playwright install --with-deps chromium`.

The command packages the Skill, unpacks it outside the repository, starts a sample workspace and extracts its editor. It replays 20 steps against both versions, checks a mobile layout and tests an actual downloaded file. Open the loopback URL printed on success. Change **Brand color** to `#7c3aed`, check **5.70:1**, then export the CSS or restart during a save. The demo stores changes in memory. Stop with Ctrl+C.

The standalone page is saved as `artifacts/theme-editor.html`. Inspect `artifacts/workspace.json` for the observations, artifact hashes and HTML replay method. The workspace was created for this project. Two unrelated public applications are documented below.

## Install the Skill

Copy the entire [playable-hero directory](skills/playable-hero/) into your agent's skills folder. For Codex, a user-level location is `~/.agents/skills/playable-hero/SKILL.md`. For Claude Code use `~/.claude/skills/playable-hero/SKILL.md`. Alternatively unpack the Skill ZIP into the corresponding parent directory. Check for an existing installation before replacing it.

In a trusted local project, ask the agent to use `playable-hero` and describe a concrete visitor action. For example, “Extract the unit converter. Verify that 37 °C becomes 98.6 °F and that reversing the units still works. Tell me which dependencies changed.” A coding agent can inspect the original caller, write the necessary adapter and scenario, run the checks and hand back the result. You can also run the CLI yourself.

```sh
HERO="$HOME/.agents/skills/playable-hero/scripts/hero.mjs"
node "$HERO" doctor
node "$HERO" discover --query "Temperature"
node "$HERO" inspect --entry src/components/calculators/ConversionCalculator.tsx
```

The scripts resolve dependencies from the target project. Discovery and inspection need TypeScript. Building needs React, React DOM, types, Vite and compatible plugins. Verification also needs Playwright 1.48+ and Chromium. [See prerequisites, commands and status codes](skills/playable-hero/references/commands.md).

## Pick the smallest working path

| What the component needs | What to supply |
| --- | --- |
| Local implementation and styles | Entry, export and required global CSS |
| Controlled values or callbacks | Inspect the real JSX caller. Preview `bind` and review before `--write` |
| Route, provider, account data or storage | A small [provider or service adapter](skills/playable-hero/references/adapters.md) with public samples |
| An operation computed entirely on a private server | A suitable test service for source evaluation, or narrow the trial to an independently meaningful client operation |

A [scenario](skills/playable-hero/references/scenarios.md) describes a meaningful outcome. Use JSON for common interactions and downloads, or a trusted Playwright module for navigation, canvas or custom gestures. Save reusable paths in a [run plan](evals/workspace/playable.json). With the original URL running, a typical review looks like this

```sh
node "$HERO" run --config playable.json --out playable-runs/review-1
node "$HERO" status --dir playable-runs/review-1
node "$HERO" serve --dir playable-runs/review-1
```

Serve the generated `dist/` in a separate page or iframe. A fresh verified build with one JS bundle, optional CSS and no other files can also become a single HTML document.

```sh
node "$HERO" export --dir playable-runs/review-1 --out handoff/demo.html --notices public-licenses.txt
```

Export replays the workflow with the combined HTML, comparing it with the original recorded observations. Include your own reviewed license notices. Check the actual browser transport in the report. The CLI refuses to overwrite previous results.

## What we tested

| Project | Actual operation | Evidence |
| --- | --- | --- |
| [SwiftCalc](evals/upstream/README.md) · React 18, Vite 5 | Find a converter from the label “Temperature”, reuse a parent hook, compare seven equations and the category layout | [Scenario](evals/upstream/scenario.mjs) |
| [DevCrate](evals/second/README.md) · React 18, Vite 8 | Keep a CSV parser, preserve multiline and quoted input, validate headers, reverse the conversion and change delimiters | [Observed results](evals/second/evidence/comparison.json) |
| [Theme workspace](evals/workspace/README.md) · React 19, Vite 7 | Supply a route and workspace context, substitute in-memory saving, check contrast, download bytes, restart and iframe behavior | [JSON workflow](evals/workspace/scenario.json) |

Each pass applies only to the selected Chromium workflow. View [test details and limitations](docs/verification.md). Run `npm run dev` for the optional image, search and typography gallery. Those examples are independent of feature discovery.

## Boundaries

- Automatic extraction targets client React components built with Vite. An agent may need to write or adjust the adapter, styles or scenario. Dynamic imports, generated modules, cross-package aliases, public asset paths, SSR, full authentication and backend behavior need individual review.
- `built-unverified` is a successful build without a comparison. `verified` requires matching observations and clean checks. Use `status` to detect changes in recorded local files. Repeat the run for a changed service or environment.
- Use a disposable source app. Scenarios can submit real actions. Host plugins, TypeScript tooling and module scenarios execute locally. Only run trusted code. Review generated assets for secrets, sample data and license requirements. The demo guard changes network APIs throughout its document. It provides diagnostics and cannot isolate untrusted code. Use a separate origin to isolate storage.

## Development

See [Contributing](CONTRIBUTING.md) for reproducible checks, package creation and the optional external field test. The [SwiftCalc fixture](evals/upstream/swift-calc/LICENSE) retains its original MIT license. The distributable Skill ZIP contains only the Skill, scripts, references, optional starters and its license.
