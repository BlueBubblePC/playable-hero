import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { discover } from '../skills/playable-hero/scripts/lib/discover.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))

function project(t, files) {
  const box = mkdtempSync(join(repo, '.discover-test-'))
  t.after(() => rmSync(box, { recursive: true, force: true }))
  const projectRoot = join(box, 'app')
  for (const [path, source] of Object.entries({ 'package.json': '{"type":"module"}', ...files })) {
    const file = join(projectRoot, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, source)
  }
  const search = options => discover({ projectRoot, ...options })
  return { box, projectRoot, search }
}

test('finds a named export by visible text or English name and traces its renamed JSX consumer', async t => {
  const { search } = project(t, {
    'src/controls.tsx': `interface Props {
        name: string
        note?: string
        onInvite: (name: string) => void
      }
      export function Counter() { return <p>Count</p> }
      export function InviteMember({ name, onInvite }: Props) {
        return <button onClick={() => onInvite(name)}>邀请成员</button>
      }`,
    'src/main.tsx': `import './index.css'
      import { InviteMember as Add } from './controls'
      export const App = () => <Add name="private-fixture-value" onInvite={() => {}} />`,
    'src/index.css': 'body { margin: 0 }',
  })
  for (const query of ['邀请成员', 'invite member', 'InviteMember']) {
    const report = await search({ query, limit: 1 })
    assert.equal(report.candidates.length, 1)
    const candidate = report.candidates[0]
    assert.equal(candidate.entry, 'src/controls.tsx')
    assert.equal(candidate.exportName, 'InviteMember')
    assert.equal(candidate.line, 7)
    assert.ok(candidate.evidence.some(reason => typeof reason === 'string' && reason.length > 0))
    const props = new Map(candidate.props.map(p => [p.name, p]))
    assert.equal(props.get('note').required, false)
    assert.equal(props.get('name').required, true)
    assert.equal(props.get('onInvite').required, true)
    assert.match(props.get('onInvite').type, /=>|callback|function/i)
    const usage = candidate.usages.find(u => u.file === 'src/main.tsx')
    assert.equal(usage.line, 3)
    assert.deepEqual([...usage.props].sort(), ['name', 'onInvite'])
    assert.ok(report.styles.includes('src/index.css'))
    assert.doesNotMatch(JSON.stringify(report), /private-fixture-value/)
  }
})

test('enumerates mountable JSX exports including default, arrows and common React wrappers', async t => {
  const { search } = project(t, {
    'src/views.tsx': `import React, { memo, forwardRef } from 'react'
      export default function Page() { return <main/> }
      export const Header = () => <header />
      export const Status: React.FC = () => <output />
      export const Badge = memo(() => <span />)
      export const Field = forwardRef<HTMLInputElement>((props, ref) => <input ref={ref} />)
      export function ParseNumber(s: string) { return Number(s) }
      function Private() { return <i/> }`,
  })
  const report = await search()
  assert.deepEqual(report.candidates.map(c => c.exportName).sort(),
    ['Badge', 'Field', 'Header', 'Status', 'default'])
  assert.ok(report.scanned >= 1)
  assert.ok(Array.isArray(report.limitations))
})

test('searches by file path and respects a project-relative scope', async t => {
  const { box, projectRoot, search } = project(t, {
    'src/users/Panel.tsx': 'export const Users = () => <section />',
    'src/billing-history/Panel.tsx': 'export const Ledger = () => <table />',
  })
  const { candidates } = await search({ query: 'billing history' })
  assert.equal(candidates[0].entry, 'src/billing-history/Panel.tsx')
  const scoped = await search({ scope: 'src/users' })
  assert.deepEqual(scoped.candidates.map(c => c.entry), ['src/users/Panel.tsx'])
  mkdirSync(join(box, 'outside'))
  symlinkSync(join(box, 'outside'), join(projectRoot, 'escape'), 'dir')
  await assert.rejects(search({ scope: '../outside' }))
  await assert.rejects(search({ scope: 'escape' }))
})

test('skips dependencies, tests, installed skills, builds and previously generated demos without running configs', async t => {
  const ignored = 'export const Fake = () => <div />'
  const { box, search } = project(t, {
    'src/main.jsx': 'export default function Home() { return <main /> }',
    'src/main.test.tsx': ignored,
    'tests/Fake.tsx': ignored,
    'node_modules/library/index.tsx': ignored,
    '.agents/skills/example/Example.tsx': ignored,
    '.claude/skills/example/Example.tsx': ignored,
    'dist/main.jsx': ignored,
    'preview/demo-manifest.json': '{"kind":"isolated-feature-demo","schemaVersion":1}',
    'preview/main.tsx': ignored,
    'vite.config.mjs': "import fs from 'node:fs'; fs.writeFileSync(new URL('../ran', import.meta.url), 'yes')",
  })
  const { candidates } = await search()
  assert.deepEqual(candidates.map(c => c.entry), ['src/main.jsx'])
  assert.equal(existsSync(join(box, 'ran')), false)
})

test('locates labels in local options, resolves config aliases and infers imported FC props through a barrel', async t => {
  const { search } = project(t, {
    'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }),
    'tsconfig.app.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    'src/types.ts': 'export interface Props { run: (input: string) => string; options?: number[] }',
    'src/picker.tsx': `import type {Props} from '@/types'
      const choices = [{ name: "Temperature" }, { name: "Length" }]
      export const UnitPicker: React.FC<Props> = () => <div>{choices.map(c => <span>{c.name}</span>)}</div>`,
    'src/index.ts': "export { UnitPicker } from './picker'",
    'src/main.tsx': `import { UnitPicker as Picker } from '@/index'
      import '@/style/global.css'
      const page = <Picker run={String} />`,
    'src/style/global.css': 'body { margin: 0 }',
  })
  for (const query of ['Temperature', 'unitpicker', 'Unit Picker']) {
    const { candidates, styles } = await search({ query })
    assert.equal(candidates[0].entry, 'src/picker.tsx')
    assert.equal(candidates[0].usages[0].file, 'src/main.tsx')
    assert.equal(candidates[0].props.find(prop => prop.name === 'run').callback, true)
    assert.equal(candidates[0].props.find(prop => prop.name === 'options').type, 'number[]')
    assert.deepEqual(styles, ['src/style/global.css'])
    assert.doesNotMatch(JSON.stringify(candidates), /Temperature/)
  }
})

test('checks resource limits and supports selecting one source file', async t => {
  const { search } = project(t, {
    'src/Huge.tsx': ' '.repeat(512 * 1024 + 1),
    'src/Small.tsx': 'export default () => <i />',
  })
  const report = await search()
  assert.equal(report.scanned, 1)
  assert.ok(report.limitations.some(text => /limit/.test(text)))
  assert.equal((await search({ scope: 'src/Small.tsx' })).candidates[0].exportName, 'default')
  await assert.rejects(search({ limit: 0 }))
  await assert.rejects(search({ limit: 51 }))
})
