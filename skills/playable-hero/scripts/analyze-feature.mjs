#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createResolver, fileInProject, fileKind, manifest, relative, within } from './lib/graph-resolver.mjs'
import { scanSource, scanStyle } from './lib/graph-scan.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const sorted = (values, key) => [...values].sort((a, b) => a[key].localeCompare(b[key], 'en'))

function readOverrides(root, filename) {
  if (!filename) return new Map()
  const config = JSON.parse(readFileSync(fileInProject(root, filename), 'utf8'))
  if (!config?.modules || typeof config.modules !== 'object' || Array.isArray(config.modules)) {
    throw new Error('Expected an overrides JSON object with a modules mapping.')
  }
  const modules = new Map()
  for (const [key, value] of Object.entries(config.modules)) {
    if (!key || typeof value !== 'string' || !value || [key, value].some(name =>
      path.isAbsolute(name) || name.includes('\\') || name.split('/').includes('..'))) {
      throw new Error(`Invalid override for "${key}". Use project-relative paths or a package name.`)
    }
    modules.set(key.replace(/^\.\//, ''), value)
  }
  return modules
}

function addBoundaries(findings, imports, entry) {
  const incoming = new Map()
  for (const edge of imports) {
    if (edge.typeOnly) continue
    const key = edge.to ?? edge.specifier
    if (!incoming.has(key)) incoming.set(key, { module: key, symbols: new Set(), consumers: new Set() })
    const record = incoming.get(key)
    record.consumers.add(edge.from)
    for (const symbol of edge.symbols) record.symbols.add(symbol)
  }
  for (const finding of findings) {
    // Prefer replacing a project's small service over imitating a third-party SDK.
    // A direct dependency of the entry has no intervening local module to replace.
    const key = finding.file === entry ? finding.boundary : finding.file
    delete finding.boundary
    if (!key || key === entry || !incoming.has(key) || finding.severity === 'info') continue
    const { symbols, consumers } = incoming.get(key)
    finding.boundary = { module: key, symbols: [...symbols].sort(), consumers: [...consumers].sort() }
  }
}

export async function analyzeFeature({ projectRoot, entry, overridesPath }) {
  if (!projectRoot || !entry) throw new Error('Specify the project root and entry file.')
  const root = realpathSync(projectRoot)
  const start = relative(root, fileInProject(root, entry))
  const require = createRequire(path.join(root, 'package.json'))
  let ts
  try { ts = require('typescript') }
  catch (error) { throw new Error(`Cannot load TypeScript in the target project. ${error.message}`) }
  const resolve = createResolver(ts, root)
  const overrides = readOverrides(root, overridesPath)
  const metadata = manifest(root)
  const dependencies = { ...metadata.dependencies, ...metadata.devDependencies, ...metadata.peerDependencies,
    ...metadata.optionalDependencies }
  const files = new Map()
  const imports = []
  const packages = new Map()
  const findings = []
  const replacements = new Map()
  const queue = [{ file: start, kind: fileKind(start) }]
  for (const { file, kind } of queue) {
    if (files.has(file) && (files.get(file).kind !== 'asset' || kind === 'asset')) continue
    const bytes = readFileSync(fileInProject(root, file))
    files.set(file, { path: file, kind, sha256: hash(bytes) })
    if (kind !== 'source' && kind !== 'style') continue
    const text = bytes.toString('utf8')
    const starts = ts.computeLineStarts(text)
    function finding(offset, category, severity, message, boundary) {
      const point = ts.computeLineAndCharacterOfPosition(starts, offset)
      const line = point.line + 1
      const column = point.character + 1
      const id = category + '-' + hash(JSON.stringify([file, line, column, message])).slice(0, 12)
      findings.push({ id, kind: category, severity, file, line, column, message, boundary })
    }
    function edge(offset, specifier, symbols = [], typeOnly = false, resource = false) {
      let target = resolve(file, specifier, typeOnly, resource)
      const original = target.kind === 'local' && overrides.has(target.to) ? target.to : specifier
      if (!typeOnly && overrides.has(original)) {
        const replacement = relative(root, fileInProject(root, overrides.get(original)))
        if (replacement === original || /\.d\.[cm]?ts$/i.test(replacement)) {
          throw new Error(`Override for ${original} must point to a different runtime file.`)
        }
        replacements.set(original, { original, replacement })
        target = { kind: 'local', to: replacement }
      }
      const { kind, to } = target
      imports.push({ from: file, specifier, to, kind, typeOnly, symbols })
      if (typeOnly) return
      if (kind === 'local') {
        const raw = resource === 'asset' || /[?&](?:url|raw)(?:[=&]|$)/.test(specifier)
        queue.push({ file: to, kind: raw ? 'asset' : fileKind(to) })
      }
      if (specifier.startsWith('/') && !specifier.startsWith('//')) {
        finding(offset, 'public-asset', 'review', `Check the root-relative asset ${specifier} in the demo.`)
      }
      if (kind === 'local') return
      const boundary = specifier.startsWith('.') || specifier.startsWith('/') ? undefined : specifier
      if (kind === 'package' && target.name) {
        packages.set(target.name, { name: target.name, version: target.version ?? dependencies[target.name] ?? null })
      }
      if (target.builtin || /^(?:server-only|next\/(?:headers|server|cache|og)|react-dom\/server|@prisma\/client)(?:\/|$)/.test(specifier)) {
        finding(offset, 'server', 'blocker', `Server dependency ${specifier} requires a browser adapter.`, boundary)
      } else if (kind === 'unresolved') {
        finding(offset, 'unresolved-import', 'blocker', `${target.reason}: ${specifier}`, boundary)
      }
      if (/^(?:react-router(?:-dom)?|@tanstack\/react-router|next\/(?:navigation|router|link))(?:\/|$)/.test(specifier)) {
        finding(offset, 'routing', 'review', `Provide routing state for ${specifier}.`, boundary)
      } else if (/^(?:axios|ky|swr|@tanstack\/react-query|@apollo\/client|graphql-request)(?:\/|$)|^(?:https?:)?\/\//.test(specifier)) {
        finding(offset, 'network', 'review', `Check offline behavior for ${specifier}.`, boundary)
      }
      if (/^(?:react-redux|@tanstack\/react-query|next-auth\/react)(?:\/|$)/.test(specifier)) {
        finding(offset, 'context', 'review', `Supply the provider for ${specifier}.`, boundary)
      }
    }
    if (kind === 'style') scanStyle(file, text, edge, finding)
    else {
      if (/\.server\.[cm]?[jt]sx?$/.test(file)) {
        finding(0, 'server', 'blocker', 'This module is marked server-only by its filename.')
      }
      if (/\.d\.[cm]?ts$/.test(file)) {
        finding(0, 'unresolved-import', 'blocker', 'A declaration file has no runtime implementation.')
      } else scanSource(ts, file, text, edge, finding)
    }
  }
  addBoundaries(findings, imports, start)
  const framework = Object.fromEntries(['react', 'vite', 'next'].map(name =>
    [name, Object.hasOwn(dependencies, name) || packages.has(name)]))
  return {
    schemaVersion: 1, projectRoot: root, entry: start, framework,
    files: sorted(files.values(), 'path'), imports, packages: sorted(packages.values(), 'name'), findings,
    replacements: sorted(replacements.values(), 'original'),
    limitations: [
      'Static analysis does not run application code, bundler plugins, or framework configuration.',
      'Package internals and type-only imports are excluded from runtime traversal.',
      'Computed resource URLs, generated styles, and runtime provider values require a browser check.'
    ]
  }
}

function saveReport(root, name, contents) {
  const output = path.resolve(root, name)
  if (path.isAbsolute(name) || !within(root, output) || !name.endsWith('.json')) {
    throw new Error('--out must be a project-relative .json file.')
  }
  let directory = root
  for (const part of relative(root, path.dirname(output)).split('/').filter(Boolean)) {
    directory = path.join(directory, part)
    const stat = lstatSync(directory, { throwIfNoEntry: false })
    if (!stat) mkdirSync(directory)
    else if (!stat.isDirectory()) throw new Error(`Unsafe output directory: ${part}`)
  }
  writeFileSync(output, contents, { flag: 'wx', mode: 0o600 })
}

async function main() {
  const { values } = parseArgs({ options: {
    project: { type: 'string' }, entry: { type: 'string' }, overrides: { type: 'string' },
    out: { type: 'string' }, help: { type: 'boolean', short: 'h' }
  } })
  if (values.help) {
    console.log('analyze-feature.mjs --project DIR --entry FILE [--overrides FILE] [--out FILE.json]')
    return
  }
  const report = await analyzeFeature({ projectRoot: values.project, entry: values.entry, overridesPath: values.overrides })
  const json = JSON.stringify(report, null, 2) + '\n'
  if (values.out) saveReport(report.projectRoot, values.out, json)
  else process.stdout.write(json)
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
