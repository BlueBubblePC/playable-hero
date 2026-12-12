import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const manifest = readFileSync(new URL('./SHA256SUMS', import.meta.url), 'utf8');
const entries = manifest.trim().split(/\r?\n/);
assert.equal(entries.length, 33, 'Incomplete SwiftCalc source manifest');
for (const line of entries) {
  const [expected, file] = line.split('  ');
  const bytes = readFileSync(new URL(`./swift-calc/${file}`, import.meta.url));
  const actual = createHash('sha256').update(bytes).digest('hex');
  assert.equal(actual, expected, `SwiftCalc source mismatch in ${file}`);
}
console.log(`Verified all ${entries.length} SwiftCalc files against SHA256SUMS.`);
