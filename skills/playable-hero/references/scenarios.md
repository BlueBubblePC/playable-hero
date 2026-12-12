# Compare what users can observe

Choose an input that distinguishes correct behavior from a static example. Specify an expected outcome independently of the demo. Include an edge case, recovery or an actual exported file. Run the same meaningful actions on the original and the standalone build. Use a disposable source project. Each side runs in a new Chromium context without prior sign-in. The original can make real requests and writes.

## JSON for shared controls

```json
{
  "viewport": { "width": 390, "height": 844 },
  "steps": [
    { "action": "fill", "label": "Brand color", "value": "#7c3aed" },
    { "action": "observe", "testId": "contrast", "as": "ratio", "read": "text", "expect": "5.70:1" },
    { "action": "observe", "testId": "preview", "as": "ink", "read": "css", "property": "color", "expect": "rgb(255, 255, 255)" },
    { "action": "download", "role": "button", "name": "Export", "as": "file", "filename": "theme.css" }
  ]
}
```

- Provide exactly one locator on each step. Use `role` with optional accessible `name`, or `label`, `text` or `testId`. Names and text match exactly. Resolve duplicate labels in the app or use a scoped module scenario.
- Actions include `click`, `check`, `uncheck`, `fill` and `select` with string `value` for the latter two, plus `press` with `key`. Select uses the option value.
- `observe` needs a unique `as`, a visible target, `read` and `expect`. Expect a string for `text`, `value`, `css` and `attribute`, a boolean for `checked`. Add `property` for CSS and attributes. Use the computed CSS property name.
- `download` clicks once, reads actual bytes and compares filename, byte count and SHA-256. Require a filename and optionally pin `sha256` too.
- Include an action and an observation after it, or a download. Checks retry while the UI updates. On success the verifier listens for 450 ms more and rechecks the final consecutive observations. Slow saves, transitions and animations need an explicit completion signal.

## A trusted Playwright module for different entry paths

Use an `.mjs` file for app navigation, drag and drop, canvas, files or multi-step assertions. Only setup should differ by mode. Return a nonempty JSON object of actual measurements. Verify visible output and independent expectations in both modes. Constant return values cannot establish fidelity.

```js
import assert from 'node:assert/strict'

export async function run(page, { mode }) {
  if (mode === 'source') await page.getByRole('button', { name: 'Convert', exact: true }).click()
  await page.getByRole('button', { name: 'Temperature', exact: true }).click()
  await page.getByPlaceholder('Enter value').fill('37')
  const result = page.getByText('Result: 37 °C = 98.6 °F', { exact: true })
  await result.waitFor({ state: 'visible' })
  const equation = await result.innerText()
  assert.equal(equation, 'Result: 37 °C = 98.6 °F')
  return { equation }
}
```

## Interpret failures

Open `comparison.json` and inspect `source` and `demo`. If the original fails, reproduce its issue first. The first unequal field appears at `firstDifference.path` when both sides produced outputs. Matching data alone cannot override a failed assertion, console error, browser exception or prohibited demo request. The verifier monitors demo network activity, including attempts the app catches. A redirect can reach its destination before detection. Browser instrumentation never establishes complete isolation.

Test keyboard use, narrow layout and restart separately if these differ between app and demo. Document untested states or environments. Keep reports containing user data or runtime errors local.
