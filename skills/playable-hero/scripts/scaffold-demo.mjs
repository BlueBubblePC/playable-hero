#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { analyzeFeature } from './analyze-feature.mjs'
import { viteSource, checkerSource } from './lib/mount-config.mjs'
import { entryHtml, entrySource, instructions } from './lib/mount-entry.mjs'
import { networkGuardSource } from './lib/mount-guard.mjs'

const help = `Usage: node scaffold-demo.mjs --project DIR --entry FILE --export NAME --out NEW_DIR
  [--adapter FILE] [--bindings FILE] [--props JSON] [--overrides JSON]
  [--styles CSS ...] [--portable-config]

Use --export default for a default component. Paths are relative to --project.
--adapter exports DemoProvider and optionally resetDemoState.
--bindings exports useDemoProps for callbacks or controlled React state.
--props provides public JSON props. --overrides maps explicit module boundaries.
Repeat --styles to import essential host styles. --portable-config skips the
host Vite config and uses @vitejs/plugin-react. The generated dist can be
served in a separate document. Verify behavior with verify-demo.mjs.
`

const slash = path => path.split(sep).join('/')
const within = (root, path) => path === root || path.startsWith(root + sep)
const source = /\.[cm]?[jt]sx?$/
const boundaryKinds = new Set(['context', 'routing', 'network', 'storage', 'environment'])
const json = obj => JSON.stringify(obj, null, 2) + '\n'
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'"
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const unique = (items, key) => [...new Map(items.map(item => [key(item), item])).values()]
const explain = items => items.map(item => item.file + ':' + item.line + ' [' + item.kind + '] ' + item.message).join('\n')

function inside(root, input, label) {
  if (!input || typeof input !== 'string' || !input.trim() || isAbsolute(input) || /[\x00-\x1f?#]/.test(input)) {
    throw new Error(label + ' must be a project-relative path.')
  }
  const path = resolve(root, input)
  if (path === root || !within(root, path)) throw new Error(label + ' must be inside the project.')
  return path
}

async function validateOutput(root, outDir) {
  const destination = inside(root, outDir, 'Output')
  const parts = relative(root, destination).split(sep)
  if (parts.some(p => /^(\.git|node_modules|\.agents|\.claude|\.github)$/i.test(p))) {
    throw new Error('Choose a separate demo directory outside source-control metadata, installed tools and dependencies.')
  }
  if (existsSync(destination)) throw new Error('Output already exists. Choose a new directory to preserve existing files.')
  let parent = dirname(destination)
  while (!existsSync(parent)) parent = dirname(parent)
  if (await realpath(parent) !== parent) throw new Error('Output parent must not redirect through a symlink.')
  return destination
}

function tsConfig(root, importPath, files) {
  const base = ['tsconfig.app.json', 'tsconfig.json'].find(name => existsSync(resolve(root, name)))
  return {
    ...(base && {extends:importPath(base)}),
    compilerOptions: {
      rootDir: importPath('.'), target:'ES2022', lib:['ES2022','DOM','DOM.Iterable'], module:'ESNext',
      moduleResolution:'Bundler', jsx:'react-jsx', noEmit:true, composite:false, declaration:false,
      declarationMap:false, emitDeclarationOnly:false, allowImportingTsExtensions:true, resolveJsonModule:true,
      ...(files.some(file => file.kind==='source' && /\.[cm]?jsx?$/i.test(file.path)) && {allowJs:true}),
      ...(base ? {} : {strict:true}),
    },
    include:['./main.tsx','./network-guard.ts',importPath('src') + '/**/*.d.ts',importPath('.') + '/*.d.ts'],
    exclude:['dist',importPath('node_modules')], references:[],
  }
}

async function prepareGraph(root, files, overridesPath) {
  const reports = []
  for (const entry of new Set(files)) reports.push(await analyzeFeature({projectRoot:root, entry, overridesPath}))
  const combined = field => reports.flatMap(r => r[field])
  return {
    ...reports[0],
    projectRoot:'.',
    roots:[...new Set(files)],
    files: unique(combined('files'), f => f.path),
    packages: unique(combined('packages'), p => p.name),
    imports: unique(combined('imports'), i => JSON.stringify([i.from,i.specifier,i.to,i.typeOnly])),
    findings: unique(combined('findings'), f => JSON.stringify([f.file,f.line,f.column,f.kind,f.message])),
    replacements: unique(combined('replacements'), r => r.original),
  }
}

export async function scaffoldDemo({projectRoot, entry, exportName, outDir, adapter, bindingsPath,
  propsPath, overridesPath, styles = [], portableConfig = false}) {
  if (!projectRoot) throw new Error('Specify --project.')
  if (!/^(?:default|[$A-Z_a-z][$\w]*)$/.test(exportName || '')) throw new Error('--export must be a JavaScript identifier or default.')
  const root = await realpath(resolve(projectRoot))
  const output = await validateOutput(root, outDir)
  const rel = path => slash(relative(root, path))
  const importPath = name => {
    const path = slash(relative(output, resolve(root, name)))
    return path.startsWith('../') || path.startsWith('./') ? path : './' + path
  }
  async function file(input, label, extension = source) {
    const path = inside(root, input, label)
    if (!existsSync(path) || !(await stat(path)).isFile()) throw new Error(label + ' file missing: ' + input)
    const actual = await realpath(path)
    if (!within(root, actual) || !extension.test(actual)) throw new Error(label + ' must be a supported project file.')
    return rel(actual)
  }
  const feature = await file(entry,'Entry')
  const provider = adapter && await file(adapter,'Adapter')
  const bindings = bindingsPath && await file(bindingsPath,'Bindings')
  const overrides = overridesPath && await file(overridesPath,'Overrides',/\.json$/)
  const propsSource = propsPath && await file(propsPath,'Props',/\.json$/)
  const sheets = []
  for (const style of styles) sheets.push(await file(style,'Stylesheet',/\.(?:css|scss|less|sass|styl)$/))
  const props = propsSource ? JSON.parse(await readFile(resolve(root,propsSource),'utf8'), (key,value) => {
    if (key === '__proto__' || (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))))) {
      throw new Error('Unsafe JSON props. Represent large integer identifiers as strings.')
    }
    return value
  }) : {}
  if (!props || Array.isArray(props) || typeof props !== 'object') throw new Error('Props must be a JSON object.')
  if (overrides) {
    const map = JSON.parse(await readFile(resolve(root,overrides),'utf8')).modules
    if (Object.keys(map ?? {}).some(key => {
      const path = resolve(root,key)
      return within(root,path) && existsSync(path) && realpathSync(path) === resolve(root,feature)
    })) throw new Error('Cannot replace the selected feature entry. Adapt only its dependencies.')
  }

  const pkg = resolve(root,'package.json')
  if (!existsSync(pkg)) throw new Error('Target project needs package.json.')
  const require = createRequire(pkg)
  const hostName = portableConfig ? undefined : ['ts','mts','mjs','js','cts','cjs'].map(ext=>'vite.config.'+ext).find(name=>existsSync(resolve(root,name)))
  const host = hostName && await file(hostName,'Vite config')
  const missing = ['react','react-dom/client','typescript','vite',...(!host ? ['@vitejs/plugin-react'] : [])].filter(name => {
    try { require.resolve(name); return false } catch { return true }
  })
  if (missing.length) throw new Error('Missing target project dependencies: ' + missing.join(', ') + '. Install them with the project package manager.')

  const analysis = await prepareGraph(root, [feature,provider,bindings,...sheets].filter(Boolean),overrides)
  const {findings,replacements} = analysis
  const blockers = findings.filter(f => f.severity === 'blocker' || f.kind === 'public-asset')
  if (blockers.length) throw new Error('Resolve dependency blockers and root-relative public assets before generating:\n'+explain(blockers))
  const boundaries = findings.filter(f => boundaryKinds.has(f.kind) && f.severity !== 'info')
  if (boundaries.length && !provider && !bindings && !replacements.length) {
    throw new Error('Supply a project-specific --adapter, --bindings or --overrides for these host dependencies:\n'+explain(boundaries))
  }
  const edges = analysis.imports.filter(i=>i.kind==='local' && i.to && !i.typeOnly).map(i=>[i.from,i.specifier,i.to])
  const styleAliases = Object.create(null)
  for (const [from,name,to] of edges) {
    if (/\.(?:css|scss|less|sass|styl)$/.test(from) && !/^[./]/.test(name)) styleAliases[name] = to
  }
  const options = {rootImport:importPath('.'),edges,replacements,host:host && importPath(host),styleAliases}
  const path = rel(output)
  const vite = ' --config ' + quote(path + '/vite.config.mjs')
  const manifest = {
    schemaVersion:1, kind:'isolated-feature-demo', projectRoot:importPath('.'), entry:feature, exportName,
    entrySha256:hash(await readFile(resolve(root,feature))), adapter:provider ?? null, bindings:bindings ?? null,
    styles:sheets, propsSource:propsSource ?? null, props, replacements, hostConfig:host ?? null,
    portableConfig: !host,
    delivery:{embed:'iframe-or-separate-document', directory:'dist'},
    adaptation:{mode:provider || bindings || replacements.length ? 'explicit-demo-adapters':'original-client-feature',
      restart:'Await optional resetDemoState and remount the provider and feature. External state needs an explicit adapter reset.'},
    commands:{typecheck:'node '+quote(path+'/typecheck.mjs'), build:'npm exec -- vite build'+vite,
      dev:'npm exec -- vite'+vite, preview:'npm exec -- vite preview'+vite},
    network:{policy:'blocked-by-default',observation:'window.__PLAYABLE_HERO_NETWORK__'},
    verification:{status:'not-run',required:'Compare observed results in source and built demo using verify-demo.mjs.'},
  }
  const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8')
  const files = {
    'LICENSE.playable-hero':license,
    'index.html':entryHtml(license),
    'main.tsx':entrySource({
      exportName, feature:importPath(feature), provider:provider && importPath(provider),
      bindings:bindings && importPath(bindings), props, styles:sheets.map(importPath),
      adapted:provider || bindings || propsSource || replacements.length,
    }),
    'network-guard.ts':networkGuardSource(),
    'tsconfig.json':json(tsConfig(root,importPath,analysis.files)),
    'vite.config.mjs':viteSource(options),
    'typecheck.mjs':checkerSource(options),
    'demo-manifest.json':json(manifest),
    'analysis.json':json(analysis),
    'README.md':instructions(manifest),
  }
  await mkdir(dirname(output),{recursive:true})
  await mkdir(output)
  try {
    for (const [name,content] of Object.entries(files)) await writeFile(resolve(output,name),content,{flag:'wx'})
  } catch (error) {
    await rm(output,{recursive:true,force:true})
    throw error
  }
  return {outputDirectory:output,manifest,analysis}
}

async function cli() {
  const options = Object.fromEntries(['project','entry','export','out','adapter','bindings','overrides','props'].map(k=>[k,{type:'string'}]))
  Object.assign(options,{help:{type:'boolean'},styles:{type:'string',multiple:true},'portable-config':{type:'boolean'}})
  const {values:v} = parseArgs({options})
  if (v.help) return console.log(help)
  if (!v.project || !v.entry || !v.export || !v.out) throw new Error(help)
  const {manifest} = await scaffoldDemo({
    projectRoot:v.project, entry:v.entry, exportName:v.export, outDir:v.out, adapter:v.adapter,
    bindingsPath:v.bindings, propsPath:v.props, overridesPath:v.overrides, styles:v.styles, portableConfig:v['portable-config'],
  })
  console.log('Created ' + v.out + '. Verification pending.')
  console.log([manifest.commands.typecheck,manifest.commands.build,manifest.commands.preview].join('\n'))
}

if (process.argv[1] && await realpath(process.argv[1]).catch(()=>null) === realpathSync(fileURLToPath(import.meta.url))) {
  try { await cli() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
