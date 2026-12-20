# Contributing

Please review [MITNC-1.0](LICENSE) before submitting changes. Only contribute work you have permission to distribute on these terms. Keep third-party materials clearly identified under their original licenses. The Skill's bundled license must match the repository license.

Install Node 22.12+ and npm. Run from the repository root.

```sh
npm ci
npm run setup:upstream
npm exec -- playwright install chromium
npm run build
npm test
npm run test:gallery
npm run test:extraction
```

The pinned SwiftCalc fixture has its own lockfile and dependencies. Keep it unchanged and on loopback. For system Chromium, set `CHROMIUM_PATH` and skip browser installation. For a new Linux runner, Playwright's `--with-deps` flag installs its system requirements. The [optional DevCrate field test](evals/second/README.md) documents a second public project outside the checkout.

- `npm run try` checks a single local fixture and serves the extracted page. `npm run dev` starts the optional gallery.
- `npm run package:skill` creates `public/downloads/playable-hero-skill.zip` and compares all packed entries to the source. Build from the repository's `skills/playable-hero` directory only. No gallery, test app, evidence or dependency installation belongs inside the distributable Skill.
- `npm run check:skill` checks internal links, metadata, script syntax, license and symlink invocation. `npm run build` also type checks and builds the gallery and packages the Skill.
- Browser tests and extraction use temporary directories. Generated files in `artifacts/` and `public/downloads/` are replaceable build outputs. Keep personal files elsewhere.

For a change to extraction, include an example of a user action, expected result, original call site and any relevant service contract. Add a regression that fails before the fix. For a supported build, assert the observed outcome, downloaded bytes or compiled module choice. Document any unsupported cases. Keep tests free of private projects, cookies, credentials and production writes. Public fixture changes should include a pinned source revision, license, checksums and exact reproduction steps.

Use `tests/` for tests, `evals/` for field checks and `skills/playable-hero/references/` for on-demand instructions. Keep the main Skill short enough to use before opening the references.
