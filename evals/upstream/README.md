# SwiftCalc unit converter

[SwiftCalc](https://github.com/seehiong/swift-calc/tree/183b6aa51e624ee570b24e1622be842c52efae95)
is a standalone calculator suite. The original app opens on the standard
calculator. Select **Convert** to reach the feature under test. On a small
screen, use the last mode button with two arrows.

## Provenance

`swift-calc/` contains all 33 tracked files from the July 27, 2025 commit,
including the original HTML, lockfile, Vite config, images and [MIT license](swift-calc/LICENSE).
Copyright © 2025 SwiftCalc. Keep the license with redistributed copies.

| Identifier | Value |
| --- | --- |
| Commit | `183b6aa51e624ee570b24e1622be842c52efae95` |
| [Git tree](https://api.github.com/repos/seehiong/swift-calc/git/trees/55e14bf1bedcacd7a526a96bcb7f900ba11d7caf) | `55e14bf1bedcacd7a526a96bcb7f900ba11d7caf` |
| [Source archive](https://codeload.github.com/seehiong/swift-calc/tar.gz/183b6aa51e624ee570b24e1622be842c52efae95) SHA-256 at retrieval | `121a6401d0d1380da6ff43cbb5a8de1f68cfc7acabe6bf35b2de3ff7d3ff3253` |
| Converter SHA-256 | `e3b84e0d43cc4bb939cd9354af449d7547cafd2ca9fc979ac7cb4a89ca0e2279` |

The extracted source tree matched the commit's Git tree. Run
`node evals/upstream/check-source.mjs` from the repository root to compare
each upstream file against [SHA256SUMS](SHA256SUMS). This also works after a
build because it reads only the listed paths. To verify the hashes against
an independent checkout, run `sha256sum -c /absolute/path/to/SHA256SUMS` from
the root of that checkout at the pinned commit.

## Run the original app

From the repository root, install the exact dependencies in SwiftCalc's
own directory. Its lockfile resolves React 18.3.1, TypeScript 5.6.3,
Vite 5.4.19 and Tailwind 3.4.17. Keep this historical fixture on loopback.

```sh
node evals/upstream/check-source.mjs
npm --prefix evals/upstream/swift-calc ci --ignore-scripts --no-audit --no-fund
npm --prefix evals/upstream/swift-calc run build
npm --prefix evals/upstream/swift-calc run preview -- --host 127.0.0.1 --port 4181 --strictPort
```

Visit [the production build](http://127.0.0.1:4181/). To check it directly
with Playwright, install the repository's dependencies and Chromium first.
Set `CHROMIUM_PATH` to use an existing Chromium executable. In a second
terminal at the repository root, run

```sh
node --input-type=module <<'JS'
import { chromium } from '@playwright/test'
import { run } from './evals/upstream/scenario.mjs'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    const page = await browser.newPage({ viewport })
    await page.goto('http://127.0.0.1:4181/')
    console.log(viewport.width, await run(page, { mode: 'source' }))
    await page.close()
  }
} finally {
  await browser.close()
}
JS
```

Stop the preview with Ctrl+C before reusing its port.

## Extraction boundary

Mount the named export `ConversionCalculator` from
`src/components/calculators/ConversionCalculator.tsx` with `src/index.css`.
Run the production build from the SwiftCalc project directory so the
upstream Tailwind config finds its relative `src/` glob.

Copy [bindings.ts](bindings.ts) into `demo-adapters/bindings.ts` in the
working copy of SwiftCalc. Its hook passes the real `useCalculator().calculate`
callback required by the component's props, as [App.tsx](swift-calc/src/App.tsx)
does. That hook uses React state and imports Math.js, which increases bundle
size. This version computes unit conversions inside the original component.

[scenario.mjs](scenario.mjs) clicks **Convert** only in the source app. Both
pages then run the same steps. The scenario reads the displayed equation,
amount and selected units after each change, checks the category grid's
computed CSS, and exercises the following seven states.

| Interaction | Visible equation |
| --- | --- |
| Open the converter | 1 m = 0.001 km |
| Change both units and enter a decimal | 2.54 cm = 1 in |
| Swap direction | 2.54 in = 6.4516 cm |
| Select Temperature and enter 37 | 37 °C = 98.6 °F |
| Enter a negative temperature | -40 °C = -40 °F |
| Change the destination | -40 °C = 233.15 K |
| Click the 100 °C preset | 100 °C = 373.15 K |

The comparison covers these length and temperature interactions. Other
calculator modes, category combinations and invalid inputs remain untested.
