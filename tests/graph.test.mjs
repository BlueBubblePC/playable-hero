import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeFeature } from '../skills/playable-hero/scripts/analyze-feature.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const cli = join(repo, 'skills/playable-hero/scripts/analyze-feature.mjs');

// Keep fixtures under the repository so each project resolves the test TypeScript install.
function project(t, files) {
  const box = mkdtempSync(join(repo, '.graph-test-'));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const projectRoot = join(box, 'app');
  for (const [path, contents] of Object.entries({ 'package.json': { type: 'module' }, ...files })) {
    const file = join(projectRoot, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  }
  const analyze = (entry, overridesPath) => analyzeFeature({ projectRoot, entry, overridesPath });
  return { projectRoot, box, analyze };
}

const blockers = report => report.findings.filter(f => f.severity === 'blocker');

test('resolves aliases in a referenced TS project, re-exports, cycles and literal import()', async t => {
  const card = "import './index'; export default () => <span>Ready</span>";
  const { projectRoot, analyze } = project(t, {
    'package.json': { dependencies: { react: '^19' }, devDependencies: { vite: '^7' } },
    'tsconfig.json': { files: [], references: [{ path: './tsconfig.app.json' }] },
    'tsconfig.app.json': {
      compilerOptions: { paths: { '@/*': ['./src/*'] }, jsx: 'react-jsx' },
      include: ['src'],
    },
    'src/App.tsx': `import { Card as Tile } from '@/cards';
      import { type Shape } from './types';
      export const lazy = () => import('./lazy');
      export const App = () => <Tile />;`,
    'src/cards/index.ts': "export { default as Card } from './Card';",
    'src/cards/Card.tsx': card,
    'src/types.ts': "import 'node:fs'; export type Shape = string;",
    'src/lazy.ts': "export { default } from './labels.json';",
    'src/labels.json': { hello: 'world' },
  });
  const report = await analyze('src/App.tsx');
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.projectRoot, projectRoot);
  assert.equal(report.entry, 'src/App.tsx');
  assert.deepEqual(report.framework, { react: true, vite: true, next: false });
  assert.deepEqual(blockers(report), []);
  const files = new Map(report.files.map(f => [f.path, f]));
  assert.equal(files.size, report.files.length);
  assert.equal(files.get('src/cards/Card.tsx').sha256, createHash('sha256').update(card).digest('hex'));
  assert.equal(files.get('src/labels.json').kind, 'data');
  const edge = spec => report.imports.find(i => i.specifier === spec);
  assert.equal(edge('@/cards').to, 'src/cards/index.ts');
  assert.deepEqual(edge('@/cards').symbols, ['Card']);
  assert.deepEqual(edge('./Card').symbols, ['default']);
  assert.equal(edge('./types').typeOnly, true);
  assert.equal(edge('./lazy').to, 'src/lazy.ts');
});

test('follows CSS imports, URL fragments and Vite asset queries from source or style entries', async t => {
  const { analyze } = project(t, {
    'src/app.js': "import './styles/base.css'; import icon from './logo.svg?url';",
    'src/styles/base.css': `/* @import "./unused.css"; */
      @import url('./colors.css') screen;
      .icon { background: url('../logo.svg#mark') }
      .brand { background: url('/brand.png') }`,
    'src/styles/colors.css': ':root { --accent: blue }',
    'src/logo.svg': '<svg/>',
    'public/brand.png': 'image',
  });
  for (const entry of ['src/app.js', 'src/styles/base.css']) {
    const report = await analyze(entry);
    const files = new Map(report.files.map(f => [f.path, f.kind]));
    assert.equal(files.get('src/styles/colors.css'), 'style');
    assert.equal(files.get('src/logo.svg'), 'asset');
    assert.ok(!report.imports.some(i => i.specifier.includes('unused')));
    assert.ok(report.findings.some(f => f.kind === 'public-asset'));
    if (entry.endsWith('.js')) {
      assert.equal(report.imports.find(i => i.specifier === './logo.svg?url').to, 'src/logo.svg');
    }
  }
});

test('checks runtime package exports independently of types and never evaluates project code', async t => {
  const { analyze, box } = project(t, {
    'main.ts': "import 'with-js'; import { type A } from 'types-only';",
    'bad.ts': "import { missing } from 'types-only'; missing();",
    'node_modules/with-js/package.json': {
      name: 'with-js', version: '2.1.0', type: 'module',
      exports: { '.': { types: './index.d.ts', import: './index.js' } },
    },
    'node_modules/with-js/index.d.ts': 'export {}',
    'node_modules/with-js/index.js': "import fs from 'node:fs'; fs.writeFileSync(new URL('../../../ran', import.meta.url), 'yes')",
    'node_modules/types-only/package.json': { name: 'types-only', version: '1.2.3', types: 'index.d.ts' },
    'node_modules/types-only/index.d.ts': 'export type A = number; export declare function missing(): void;',
    'vite.config.mjs': "import fs from 'node:fs'; fs.writeFileSync(new URL('../ran', import.meta.url), 'yes')",
  });
  const report = await analyze('main.ts');
  assert.deepEqual(blockers(report), []);
  assert.equal(report.packages.find(p => p.name === 'with-js').version, '2.1.0');
  assert.ok(blockers(await analyze('bad.ts')).some(f => f.kind === 'unresolved-import'));
  assert.equal(existsSync(join(box, 'ran')), false);
});

test('reports positioned server, computed import and unresolved blockers', async t => {
  const { analyze } = project(t, {
    'src/main.ts': "import 'node:fs/promises';\nconst load = (name: string) => import(name);\nimport './missing';",
  });
  const findings = blockers(await analyze('src/main.ts'));
  for (const [kind, line] of [['server', 1], ['dynamic-import', 2], ['unresolved-import', 3]]) {
    const finding = findings.find(f => f.kind === kind);
    assert.equal(finding?.file, 'src/main.ts');
    assert.equal(finding.line, line);
    assert.ok(finding.column >= 1 && finding.id && finding.message);
  }
});

test('applies local and package substitutions before traversal, recording only used mappings', async t => {
  const modules = {
    'src/service.ts': 'adapters/service.ts',
    '@acme/io/live': 'adapters/io.ts',
    'unused': 'adapters/unused.ts',
  };
  const { analyze } = project(t, {
    'src/App.ts': "import { load } from './service'; import io from '@acme/io/live'; export const run = () => load(io);",
    'src/service.ts': "import 'node:fs'; export const load = () => import(target);",
    'adapters/service.ts': 'export const load = value => value;',
    'adapters/io.ts': "export default 'offline';",
    'adapters/unused.ts': "import 'node:child_process';",
    'overrides.json': { modules },
  });
  const report = await analyze('src/App.ts', 'overrides.json');
  assert.deepEqual(blockers(report), []);
  assert.deepEqual(report.files.map(f => f.path).sort(), ['adapters/io.ts', 'adapters/service.ts', 'src/App.ts']);
  assert.deepEqual(report.replacements.map(r => r.original).sort(), ['@acme/io/live', 'src/service.ts']);
  for (const { original, replacement } of report.replacements) {
    assert.equal(replacement, modules[original]);
    assert.ok(report.imports.some(i => i.kind === 'local' && i.to === replacement));
  }
});

test('rejects entry escapes and blocks imports outside the project, including symlinks', async t => {
  const { projectRoot, box, analyze } = project(t, {
    'main.ts': "import '../outside';\nimport './link';",
  });
  writeFileSync(join(box, 'outside.ts'), 'export {}');
  symlinkSync(join(box, 'outside.ts'), join(projectRoot, 'link.ts'));
  await assert.rejects(analyze('../outside.ts'));
  await assert.rejects(analyze('link.ts'));
  const report = await analyze('main.ts');
  assert.deepEqual(report.files.map(f => f.path), ['main.ts']);
  assert.deepEqual(blockers(report).map(f => f.line).sort(), [1, 2]);
});

test('symlinked CLI prints JSON and writes only fresh files within the selected project', t => {
  const { projectRoot, box } = project(t, { 'app.ts': 'export const ready = true;' });
  const link = join(box, 'analyze.mjs');
  symlinkSync(cli, link);
  symlinkSync(box, join(projectRoot, 'outside'), 'dir');
  const run = (...args) => spawnSync(process.execPath,
    [link, '--project', projectRoot, '--entry', 'app.ts', ...args], { cwd: box, encoding: 'utf8' });
  const stdout = run();
  assert.equal(stdout.status, 0, stdout.stderr);
  assert.equal(JSON.parse(stdout.stdout).entry, 'app.ts');
  const first = run('--out', 'graph.json');
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(readFileSync(join(projectRoot, 'graph.json'), 'utf8')).entry, 'app.ts');
  assert.notEqual(run('--out', 'graph.json').status, 0);
  assert.notEqual(run('--out', '../escaped.json').status, 0);
  assert.notEqual(run('--out', 'outside/escaped.json').status, 0);
  assert.equal(existsSync(join(box, 'escaped.json')), false);
});

test('suggests an adapter contract from all runtime consumers, even those visited later', async t => {
  const { analyze } = project(t, {
    'main.ts': `import api, { get as load, type User } from './service.js';
      export * from './more';
      import { readFile as read } from 'node:fs/promises';`,
    'service.ts': `import {readFileSync} from 'node:fs';
      export const get = () => readFileSync('data');
      export const save = () => fetch('/api');
      export default {get, save};`,
    'more.ts': "export { save as push } from './service';",
  });
  const report = await analyze('main.ts');
  const expected = {
    module: 'service.ts', symbols: ['default', 'get', 'save'], consumers: ['main.ts', 'more.ts'],
  };
  for (const kind of ['server', 'network']) {
    assert.deepEqual(report.findings.find(f => f.file === 'service.ts' && f.kind === kind)?.boundary, expected);
  }
  assert.deepEqual(report.findings.find(f => f.file === 'main.ts')?.boundary, {
    module: 'node:fs/promises', symbols: ['readFile'], consumers: ['main.ts'],
  });
  assert.deepEqual(await analyze('main.ts'), report);
});

test('reports runtime integration concerns, ignoring comments, type references and raw source assets', async t => {
  const { analyze } = project(t, {
    'main.tsx': `import source from './raw.ts?raw';
      type Ref = import('node:fs').PathLike;
      const resource = new URL('./raw.ts', import.meta.url);
      const endpoint = import.meta.env.VITE_API;
      const value = useContext(ctx);
      const route = useNavigate();
      const user = window.sessionStorage.getItem('user');
      const request = fetch(endpoint);
      // import('./absent')
      const view = <img src="/brand.png" />;`,
    'raw.ts': "import 'node:fs';",
  });
  const report = await analyze('main.tsx');
  assert.deepEqual(blockers(report), []);
  assert.equal(report.files.find(f => f.path === 'raw.ts')?.kind, 'asset');
  assert.ok(report.imports.some(i => i.specifier === 'node:fs' && i.typeOnly));
  for (const kind of ['environment', 'context', 'routing', 'storage', 'browser', 'network', 'public-asset']) {
    assert.ok(report.findings.some(f => f.kind === kind), kind);
  }
  assert.equal(new Set(report.findings.map(f => f.id)).size, report.findings.length);
});
