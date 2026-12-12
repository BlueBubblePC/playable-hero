/** Resolve demo boundaries using the effective edges discovered during analysis.
 * This code is emitted, so generated projects have no dependency on the skill.
 */
function createBoundaryIndex(projectRoot, resolve, edges, replacements) {
  const clean = name => name.split('?')[0].replaceAll('\\', '/')
  const absolute = name => clean(resolve(projectRoot, name))
  const suffix = name => name.slice(name.split('?')[0].length)
  const key = (importer, name) => clean(importer) + '\0' + name
  const routes = new Map(edges.map(([from, name, to]) => [key(absolute(from), name), absolute(to)]))
  const mapped = new Map(replacements.map(({original, replacement}) => [original, absolute(replacement)]))
  const targets = new Set(mapped.values())
  const local = new Map()
  for (const [original, target] of mapped) {
    const id = absolute(original)
    local.set(id, target)
    if (/\.[cm]?[jt]sx?$/.test(id)) {
      const short = id.replace(/\.[cm]?[jt]sx?$/, '')
      local.set(short, target)
      local.set(short + '.js', target)
    }
  }
  function explicit(name, importer) {
    const target = mapped.get(clean(name)) || local.get(clean(name))
    if (target) return target + suffix(name)
    if (!importer) return null
    const next = routes.get(key(importer, name))
    return targets.has(next) ? next + suffix(name) : null
  }
  function fallback(name, importer) {
    const next = importer && routes.get(key(importer, name))
    return next ? next + suffix(name) : null
  }
  return {explicit, fallback}
}

function indexSource({rootImport, edges, replacements}) {
  return `import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const projectRoot = fileURLToPath(new URL(${JSON.stringify(rootImport + '/')}, import.meta.url))
const demoRoot = fileURLToPath(new URL('.', import.meta.url))
${createBoundaryIndex.toString()}
const index = createBoundaryIndex(projectRoot, resolve, ${JSON.stringify(edges)}, ${JSON.stringify(replacements)})
`
}

export function viteSource(options) {
  const {host, styleAliases} = options
  // Vite resolves project aliases before pre-transform plugins. Give each
  // analyzed adapter its own exact alias to preserve the effective graph.
  // A string alias would also redirect unrelated imports of child modules.
  const targets = new Set(options.replacements.map(r => r.replacement))
  const exact = new Map()
  for (const [, name, target] of options.edges) {
    if (name.startsWith('.') || name.startsWith('/') || !targets.has(target)) continue
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    exact.set('^' + escaped + '$', target + name.slice(name.split('?')[0].length))
  }
  return `import { defineConfig } from 'vite'
${host ? 'import projectConfig from ' + JSON.stringify(host) : "import react from '@vitejs/plugin-react'"}
${indexSource(options)}
export default defineConfig(async env => {
  const upstream = ${host ? "await (typeof projectConfig === 'function' ? projectConfig(env) : projectConfig)" : "{plugins:[react()]}"}
  const inherited = upstream?.resolve?.alias || []
  const aliases = Array.isArray(inherited)
    ? inherited : Object.entries(inherited).map(([find, replacement]) => ({find, replacement}))
  const adapters = ${JSON.stringify([...exact])}.map(([pattern, target]) => ({
    find: new RegExp(pattern), replacement: resolve(projectRoot, target)
  }))
  const styles = Object.entries(${JSON.stringify(styleAliases)}).map(([find, target]) => ({
    find, replacement: resolve(projectRoot, target)
  }))
  return {
    root: demoRoot,
    base: './',
    publicDir: false,
    envDir: false,
    plugins: [
      {name: 'playable-explicit-adapters', enforce: 'pre', resolveId(id, importer) {return index.explicit(id, importer)}},
      ...(upstream?.plugins ?? []),
      {name: 'playable-local-paths', enforce: 'post', resolveId(id, importer) {return index.fallback(id, importer)}},
    ],
    css: upstream?.css,
    assetsInclude: upstream?.assetsInclude,
    esbuild: {...(upstream?.esbuild || {}), jsx: 'automatic', define: {}},
    resolve: {
      ...upstream?.resolve, alias: [...adapters, ...styles, ...aliases],
      dedupe: [...new Set([...(upstream?.resolve?.dedupe || []), 'react', 'react-dom'])]
    },
    server: {host:'127.0.0.1', open:false, fs:{allow:[projectRoot]}},
    preview: {host:'127.0.0.1', open:false},
    build: {
      target: 'es2022', outDir: resolve(demoRoot,'dist'), emptyOutDir: true, sourcemap: false,
      rollupOptions: {input: resolve(demoRoot,'index.html')},
    }
  }
})
`
}

// TypeScript paths cannot express relative import overrides. Resolve those
// through the compiler host without changing the product's tsconfig.
export function checkerSource(options) {
  return `import ts from 'typescript'
${indexSource(options)}
const configPath = resolve(demoRoot, 'tsconfig.json')
const diagnostics = []
const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
  ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => diagnostics.push(d)
})
if (parsed) {
  const options = parsed.options
  const host = ts.createCompilerHost(options)
  const cache = ts.createModuleResolutionCache(projectRoot, host.getCanonicalFileName, options)
  host.resolveModuleNameLiterals = (literals, importer, redirected, compilerOptions, source) =>
    literals.map(literal => {
      const text = literal.text
      const mode = ts.getModeForUsageLocation(source, literal, compilerOptions)
      const lookup = name => ts.resolveModuleName(name, importer, compilerOptions, host, cache, redirected, mode)
      // Query imports such as ?raw use bundler-specific types.
      if (text.includes('?')) return lookup(text)
      const replacement = index.explicit(text, importer)
      if (replacement) return lookup(replacement)
      const upstream = lookup(text)
      if (upstream.resolvedModule) return upstream
      const path = index.fallback(text, importer)
      return path && /\\.[cm]?[jt]sx?$/.test(path) ? lookup(path) : upstream
    })
  const roots = parsed.fileNames.filter(path => path.startsWith(demoRoot) || /\\.d\\.[cm]?ts$/i.test(path))
  const program = ts.createProgram({rootNames:roots, options, host})
  diagnostics.push(...parsed.errors, ...ts.getPreEmitDiagnostics(program))
}
if (diagnostics.length) {
  console.error(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => projectRoot,
    getCanonicalFileName: name => name,
    getNewLine: () => '\\n'
  }))
  process.exitCode = 1
} else console.log('Checked the demo entry and its effective imports.')
`
}
