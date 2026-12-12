# Optional field test with DevCrate

[DevCrate](https://github.com/Aakif-Kohari/DevCrate/tree/3261b4286efacb2f8e947d4df74f5e47e92c5d1d)
is an independent browser utility suite. This test extracts the CSV and JSON
converter and its parser. The project uses the [MIT license](https://github.com/Aakif-Kohari/DevCrate/blob/3261b4286efacb2f8e947d4df74f5e47e92c5d1d/LICENSE),
copyright © 2026 Aakif Kohari. Retain that notice when redistributing the converter.

## Reproduce the comparison

Start at the Playable Hero repository root with Node 24, npm, curl, tar,
sha256sum and Chromium. Set `CHROMIUM_PATH` if Chromium is outside PATH.
The commands download the pinned source into a fresh temporary directory.
Playwright installs in its parent so the original package and lockfile stay intact.
The original page requests Google Fonts. Network failures there can cause
a source console error.

```sh
set -eu
repo="$PWD"
hero="$repo/skills/playable-hero/scripts/hero.mjs"
export CHROMIUM_PATH="${CHROMIUM_PATH:-$(command -v chromium)}"
work=$(mktemp -d)
echo "$work"
cd "$work"
commit=3261b4286efacb2f8e947d4df74f5e47e92c5d1d
curl -fsSL "https://codeload.github.com/Aakif-Kohari/DevCrate/tar.gz/$commit" -o source.tar.gz
echo '071f38219890a21c2824e1139c74eeba72520712f95b72c27e42b9ec4910145e  source.tar.gz' | sha256sum -c -
mkdir app
tar -xzf source.tar.gz --strip-components=1 -C app
npm install --ignore-scripts --no-audit --no-fund --no-save playwright@1.66.0
cd app
npm ci --ignore-scripts --no-audit --no-fund
npm run build
cp "$repo/evals/second/scenario.mjs" .
node "$hero" doctor
node "$hero" discover --query 'CSV to JSON' --limit 1
entry=src/tools/csv-json-converter/index.tsx
node "$hero" inspect --entry "$entry"
node "$hero" run --entry "$entry" --export default --styles src/index.css \
  --source-dist dist --scenario scenario.mjs --out validated
node "$hero" status --dir validated
```

## What the scenario checks

[The scenario](scenario.mjs) navigates through DevCrate's sidebar. Its route
transition briefly mounts a temporary textarea, so the test waits for the
incoming page before entering data. The demo opens directly on the converter.
Both pages then receive identical UI actions and assertions.

- Parse quoted commas, an embedded newline and leading zeros into JSON.
- Turn off the header option and compare arrays including the first row.
- Re-enable headers and check the duplicate-column validation message.
- Switch direction, recover the original CSV exactly and change the delimiter to a tab.

## Recorded result

The [run](evidence/run.json) used Node 24.22.3, React 18.3.1, Vite 8.4.1,
Playwright 1.66.0 and Chromium 156.0.8078.79. The isolated build was
185,446 bytes across three files. It used DevCrate's component, parser and
global CSS unchanged, with no bindings or module replacements. Keep the
global stylesheet isolated in a separate document or iframe.

All five [observations](evidence/comparison.json) matched, including the
duplicate-header error. Both pages rendered the direction controls using
the original flex layout. Chromium reported no page or console errors, and
the demo recorded no network violations. The [status check](evidence/status.json)
found all tracked inputs, outputs and evidence unchanged.

The JSON files record one desktop workflow. The local server ports were
temporary. Regenerate the checkout and build above to inspect the live
artifact or repeat the status check. This test does not establish full visual
parity, mobile behavior or coverage of other tools.
