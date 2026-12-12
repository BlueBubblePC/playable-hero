import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = 'skills/playable-hero/templates/';
const starters = ['transform/JsonFormatter.tsx', 'explore/PaletteExplorer.tsx', 'adjust/ReadingWidth.tsx']
  .map(relative => base + relative);
const require = createRequire(import.meta.url);
function checker(...args) {
  return spawnSync(process.execPath, ['skills/playable-hero/scripts/check-demo.mjs', ...args], { encoding: 'utf8', cwd: root });
}

test('checker distinguishes incorrect usage, missing imports and complete direct imports', async t => {
  assert.match(checker('--help').stdout, /--component/);
  assert.equal(checker('--component').status, 2);
  assert.equal(checker('--extra').status, 2);
  const dir = await mkdtemp(join(tmpdir(), 'skill check '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'Index.tsx');
  await writeFile(entry, [
    "import './missing.module.css';",
    "export { value } from './value.js';",
    "export function Demo() { return <button>Try it</button>; }",
  ].join('\n'));
  const failed = checker('--component', entry, '--json');
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).errors.length, 2);
  await writeFile(join(dir, 'missing.module.css'), '.demo{}');
  await writeFile(join(dir, 'value.ts'), 'export const value = 42;');
  const passed = checker('--component', entry, '--json');
  assert.equal(passed.status, 0, passed.stdout);
  assert.equal(JSON.parse(passed.stdout).relativeImports, 2);
  assert.ok(JSON.parse(passed.stdout).limitations.length);
});

test('all standalone starters typecheck and resolve their local styles', () => {
  for (const component of starters) {
    const check = checker('--component', component, '--json');
    assert.equal(check.status, 0, check.stdout);
    assert.equal(JSON.parse(check.stdout).relativeImports, 1);
  }
  const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--strict', '--noEmit',
    '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler', '--jsx', 'react-jsx',
    '--types', 'vite/client', '--skipLibCheck', ...starters], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

// Build a temporary host in memory so the starters cannot inherit the gallery's CSS.
async function serve(t) {
  const { build } = await import('vite');
  const id = join(root, 'test-host.tsx');
  const source = [
    "import { createRoot } from 'react-dom/client';",
    ...starters.map((path, i) => "import { " + ['JsonFormatter', 'PaletteExplorer', 'ReadingWidth'][i] + " } from './" + path + "';"),
    "createRoot(document.getElementById('app')).render(<><JsonFormatter /><JsonFormatter /><PaletteExplorer /><ReadingWidth /></>);",
  ].join('\n');
  const { output } = await build({
    configFile: false, root, publicDir: false, logLevel: 'error', esbuild: { jsx: 'automatic' },
    plugins: [{ name: 'starters-host', resolveId(name) { if (name === id) return id; }, load(name) { if (name === id) return source; } }],
    build: { write: false, cssCodeSplit: false, rollupOptions: { input: id } },
  });
  const js = output.find(asset => asset.type === 'chunk' && asset.isEntry).code;
  const css = output.find(asset => asset.fileName.endsWith('.css')).source;
  const server = createServer((req, res) => {
    if (req.url === '/bundle.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(js);
    if (req.url === '/style.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(css);
    if (req.url !== '/') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' }).end(
      '<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><button id="outside" style="color:green">Host</button>' +
      '<form id="app"></form><script>window.submits=0; document.forms[0].onsubmit=e=>{e.preventDefault();window.submits++}</script>' +
      '<script type="module" src="/bundle.js"></script></body></html>');
  });
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

test('embedded starters preserve exact downloads, independent state, keyboard layout and host form behavior', async t => {
  const url = await serve(t);
  const chromium = require('@playwright/test').chromium;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const json = page.getByLabel('JSON input').first();
  const sample = await json.inputValue();
  const source = '{"id":9007199254740993,"id":1e400,"list":[-0,1.0000,{},[],"a, b { } : \\" \\u0041"]}';
  await json.fill(source);
  await page.getByRole('button', { name: 'Format JSON' }).first().click();
  const save = page.getByRole('button', { name: 'Download JSON' }).first();
  assert.equal(await page.getByRole('button', { name: 'Download JSON' }).last().isDisabled(), true);
  const waiting = page.waitForEvent('download');
  await save.click();
  const download = await waiting;
  assert.equal(download.suggestedFilename(), 'formatted.json');
  const actual = await readFile(await download.path(), 'utf8');
  assert.equal(actual, [
    '{', '  "id": 9007199254740993,', '  "id": 1e400,', '  "list": [',
    '    -0,', '    1.0000,', '    {},', '    [],', '    "a, b { } : \\" \\u0041"', '  ]', '}',
  ].join('\n'));
  await page.getByLabel('Indentation').first().selectOption('4');
  assert.ok(await save.isDisabled());
  for (const [text, message] of [['{broken', /valid JSON/], ['x'.repeat(10_001), /10,000/],
    ['['.repeat(101) + ']'.repeat(101), /100 levels/],
    ['['.repeat(90) + '0,'.repeat(4000) + '0' + ']'.repeat(90), /250,000/]]) {
    await json.fill(text);
    await page.getByRole('button', { name: 'Format JSON' }).first().click();
    await page.getByText(message).first().waitFor();
    assert.ok(await save.isDisabled());
  }
  await page.getByRole('button', { name: 'Reset JSON' }).first().click();
  assert.equal(await json.inputValue(), sample);
  await page.getByRole('button', { name: /Ocean blue/ }).click();
  await page.getByText('#00689D', { exact: true }).waitFor();
  const search = page.getByLabel('Find a color');
  await search.fill('forest');
  assert.equal(await page.getByText('#00689D', { exact: true }).count(), 0);
  await search.fill('nothing-matchable');
  await page.getByText('No matching colors.').waitFor();
  await page.getByRole('button', { name: 'Reset palette' }).click();
  await page.getByRole('button', { name: /Ocean blue/ }).waitFor();
  const slider = page.getByRole('slider', { name: /Column width/ });
  const column = page.getByLabel('Reading preview');
  const box = await column.boundingBox();
  await slider.press('Home');
  assert.ok((await column.boundingBox()).width < box.width);
  await page.getByLabel('Reading text').fill('text');
  assert.equal(await column.textContent(), 'text');
  await page.getByRole('button', { name: 'Reset reading' }).click();
  assert.equal((await column.boundingBox()).width, box.width);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll('[id]'), item => item.id);
    return {
      submits: window.submits,
      uniqueIds: ids.length === new Set(ids).size,
      outside: getComputedStyle(document.querySelector('#outside')).color,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  }), { submits: 0, uniqueIds: true, outside: 'rgb(0, 128, 0)', overflow: false });
  assert.deepEqual(errors, []);
});
