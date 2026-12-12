import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { inferBindings } from '../skills/playable-hero/scripts/lib/bindings.mjs'

const base = fileURLToPath(new URL('.', import.meta.url))

function fixture(t, feature = './Feature', hooks = './hooks') {
  const projectRoot = mkdtempSync(join(base, '.bindings-'))
  t.after(() => rmSync(projectRoot, { recursive: true, force: true }))
  const write = (file, data) => {
    const name = join(projectRoot, file)
    mkdirSync(dirname(name), { recursive: true })
    writeFileSync(name, data)
  }
  write('src/Feature.tsx', `export const Counter = (props: { value: number, onChange: () => void }) => <output>{props.value}</output>
    export default function Panel(props: { value: number, count?: number, onSave?: () => void }) { return <output>{props.value}</output> }`)
  write('src/hooks.ts', `throw new Error("never execute this source")
    export function useCounter() { return { count: 7, increment() {} } }
    export function useWithId(id: number) { return { count: id } }
    export default function useOther() { return { total: 3 } }
    export function save() {}`)
  const imports = `import Panel, { Counter as Meter } from '${feature}'
import useOther, { useCounter as useStateModel, useWithId, save as persist } from '${hooks}'
`
  const outputPath = 'demo/generated/state.ts'
  const infer = (body, options) => {
    write('src/App.tsx', imports + body)
    return inferBindings({ projectRoot, usage: 'src/App.tsx', entry: 'src/Feature.tsx',
      exportName: 'Counter', outputPath, ...options })
  }
  return { projectRoot, infer, write, outputPath }
}

test('infers renamed object fields and direct members once per hook, without evaluating app modules', t => {
  const { infer, projectRoot, write, outputPath } = fixture(t)
  const result = infer(`function App() {
    const model = useStateModel()
    const { increment: plus } = model
    return <Meter onChange={plus} value={model.count} />
  }`)
  assert.deepEqual(result.reasons, [])
  assert.deepEqual(result.props, ['onChange', 'value'])
  assert.deepEqual(result.hooks, ['useStateModel'])
  assert.equal(result.line, 6)
  assert.equal(result.code.match(/useStateModel\(\)/g).length, 1)
  assert.match(result.code, /from "\.\.\/\.\.\/src\/hooks"/)
  assert.match(result.code, /onChange: demoState1.increment/)
  assert.match(result.code, /value: demoState1.count/)
  assert.equal(existsSync(join(projectRoot, outputPath)), false)

  checkGeneratedModule(projectRoot, write, outputPath, result.code)
})

// The generated import must work outside the original tsconfig and without aliases.
function checkGeneratedModule(projectRoot, write, outputPath, code) {
  write(outputPath, code)
  write('src/Check.ts', `import { useDemoProps } from '../demo/generated/state'
    import { Counter } from './Feature'
    Counter(useDemoProps())`)
  const p = ts.createProgram([join(projectRoot, 'src/Check.ts')], {
    jsx: ts.JsxEmit.Preserve, skipLibCheck: true, types: [], noEmit: true,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler
  })
  assert.deepEqual(ts.getPreEmitDiagnostics(p).map(d => d.messageText), [])
}

test('resolves path aliases from a referenced app config and rebases the hook import', t => {
  const { infer, write, projectRoot, outputPath } = fixture(t, '@/features', '@/hooks')
  write('tsconfig.json', JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }))
  write('tsconfig.app.json', JSON.stringify({
    compilerOptions: { paths: { '@/features': ['./src/Feature'], '@/*': ['./src/*'] } },
    include: ['src']
  }))
  const result = infer(`function App() {
    const { count, increment: add } = useStateModel()
    return <Meter value={count} onChange={add} />
  }`)
  assert.deepEqual(result.reasons, [])
  assert.deepEqual(result.hooks, ['useStateModel'])
  assert.match(result.code, /from "\.\.\/\.\.\/src\/hooks"/)
  checkGeneratedModule(projectRoot, write, outputPath, result.code)
})

test('declines an aliased hook if its generated relative path would select a different file', t => {
  const { infer, write } = fixture(t, './Feature', '@/hooks')
  write('tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@/hooks': ['./src/hooks.ts'] } } }))
  write('src/hooks.js', 'export function useCounter() { return { count: 999 } }')
  const result = infer('function App(){ const { count } = useStateModel(); return <Meter value={count} /> }')
  assert.equal(result.code, null)
  assert.match(result.reasons[0], /ambiguous at the output/)
})

test('declines package imports, paths into dependencies, and symlinks outside the project', t => {
  const { infer, write, projectRoot } = fixture(t, './Feature', 'model')
  const outside = mkdtempSync(join(base, '.bindings-external-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  const hook = 'export function useCounter() { return { count: 42 } }'
  write('node_modules/model/index.ts', hook)
  writeFileSync(join(outside, 'hook.ts'), hook)
  symlinkSync(outside, join(projectRoot, 'linked'), 'dir')
  symlinkSync(join(projectRoot, 'node_modules/model'), join(projectRoot, 'lib'), 'dir')
  const body = 'function App(){ const { count } = useStateModel(); return <Meter value={count} /> }'
  for (const path of [null, './node_modules/model', './lib', './linked/hook']) {
    const paths = path ? { model: [path] } : {}
    write('tsconfig.json', JSON.stringify({ compilerOptions: { paths } }))
    assert.equal(infer(body).code, null, String(path))
  }
})

test('preserves hook order, supports default exports and direct imported callbacks', t => {
  const { infer } = fixture(t)
  const res = infer(`function Page() {
    const { count: current } = useStateModel()
    const totals = useOther()
    return <Panel value={totals.total} count={current} onSave={persist} />
  }`, { exportName: 'default' })
  assert.deepEqual(res.reasons, [])
  assert.deepEqual(res.hooks, ['useStateModel', 'useOther'])
  assert.match(res.code, /import useOther from/)
  assert.match(res.code, /import \{ save as persist \}/)
  assert.match(res.code, /value: demoState2.total/)
  assert.match(res.code, /count: demoState1.count/)
  assert.match(res.code, /onSave: persist/)
})

test('requires one real imported JSX callsite, disambiguated by a 1-based opening line', t => {
  const { infer } = fixture(t)
  const source = `function App() {
    const { count } = useStateModel()
    return <>
      <Meter value="private-fixture-value" />
      <Meter value={count} />
    </>
  }`
  const ambiguous = infer(source)
  assert.equal(ambiguous.code, null)
  assert.match(ambiguous.reasons[0], /multiple.*--line/i)
  assert.equal(infer(source, { usageLine: 7 }).line, 7)
  assert.match(infer(source, { usageLine: 7 }).code, /value: demoState1.count/)
  assert.equal(infer(source, { usageLine: 6 }).code, null)
  assert.equal(infer(source, { usageLine: 3 }).code, null)
  assert.equal(infer('function App(Meter) { return <Meter value={persist} /> }').code, null)
})

test('declines unproven wiring and never echoes literal data, defaults or arbitrary expressions', t => {
  const { infer } = fixture(t)
  for (const body of [
    'return <Meter value="private-fixture-value" />',
    'return <Meter value={dangling} />',
    'const model = useStateModel(); return <Meter {...model} />',
    'const model = useStateModel(); return <Meter value={model.missing} />',
    'const model = useStateModel(); model.count = 12; return <Meter value={model.count} />',
    'const model = useStateModel(); modify(model); const { count } = model; return <Meter value={count} />',
    'const model = useStateModel(); return <Meter value={model.count + 1} />',
    'const model = useWithId(1); return <Meter value={model.count} />',
    'const model = useWithId(); return <Meter value={model.count} />',
    'const useStateModel = () => ({ count: 0 }); const model = useStateModel(); return <Meter value={model.count} />',
    'let { count } = useStateModel(); return <Meter value={count} />',
    'const { count = "private-fixture-value" } = useStateModel(); return <Meter value={count} />',
    'return <Meter value={persist}>private-fixture-value</Meter>',
    'return <Meter onChange={persist} value={42} />',
  ]) {
    const report = infer('function App() {' + body + '}')
    assert.equal(report.code, null, body)
    assert.ok(report.reasons.length)
    assert.doesNotMatch(JSON.stringify(report), /private-fixture-value/)
  }
})

test('rejects missing runtime exports and type-only references', t => {
  const { infer, write } = fixture(t)
  const body = 'function App() { const model = useStateModel(); return <Meter value={model.count} /> }'
  write('src/hooks.ts', 'export declare function useCounter(): { count: number }')
  assert.equal(infer(body).code, null)
  write('src/hooks.ts', 'export type useCounter = () => { count: number }')
  assert.equal(infer(body).code, null)
  write('src/hooks.ts', 'export function useSomethingElse() { return { count: 0 } }')
  assert.equal(infer(body).code, null)
})
