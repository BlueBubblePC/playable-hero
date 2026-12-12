import { createRequire, isBuiltin } from 'node:module'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'

const extensions = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '.cjs', '.cts']
const declaration = /\.d\.[cm]?ts$/i
export const relative = (root, file) => path.relative(root, file).split(path.sep).join('/')
export const within = (root, file) => !/^(?:\.\.(?:\/|$)|\/)/.test(relative(root, file)) &&
  !path.isAbsolute(path.relative(root, file))

export function fileInProject(root, name) {
  const absolute = path.resolve(root, name)
  if (!within(root, absolute) || !within(root, realpathSync(absolute))) {
    throw new Error(`Path escapes project root: ${name}`)
  }
  if (!statSync(absolute).isFile()) throw new Error(`Expected a file: ${name}`)
  return absolute
}

export function fileKind(file) {
  if (/\.[cm]?[jt]sx?$/i.test(file)) return 'source'
  if (/\.(?:css|s[ac]ss|less|styl|pcss|postcss)$/i.test(file)) return 'style'
  if (/\.json$/i.test(file)) return 'data'
  return 'asset'
}

function isFile(file) {
  return statSync(file, { throwIfNoEntry: false })?.isFile()
}

function findFile(base) {
  if (isFile(base)) return base
  for (const ext of extensions) if (isFile(base + ext)) return base + ext
  for (const ext of extensions) {
    const index = path.join(base, 'index' + ext)
    if (isFile(index)) return index
  }
}

export function packageName(specifier) {
  return specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
}

export function manifest(directory) {
  const filename = path.join(directory, 'package.json')
  return isFile(filename) ? JSON.parse(readFileSync(filename, 'utf8')) : {}
}

function packageVersion(name, filename) {
  let directory = path.dirname(filename)
  while (path.dirname(directory) !== directory) {
    const metadata = manifest(directory)
    if (metadata.name === name) return metadata.version ?? null
    directory = path.dirname(directory)
  }
  return null
}

// A solution config can delegate all its paths to an application project.
// Pick the nearest matching config for each importing file, including nested projects.
function projectOptions(ts, root) {
  const cache = new Map()
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename)
    cache.set(filename, [])
    const config = ts.getParsedCommandLineOfConfigFile(filename, {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'))
      }
    })
    const configs = [{ options: config.options, files: new Set(config.fileNames) }]
    for (const reference of config.projectReferences ?? []) {
      const child = ts.resolveProjectReferencePath(reference)
      if (within(root, child) && isFile(child)) configs.push(...load(fileInProject(root, child)))
    }
    cache.set(filename, configs)
    return configs
  }
  return (file) => {
    for (let directory = path.dirname(file); within(root, directory); directory = path.dirname(directory)) {
      for (const name of ['tsconfig.json', 'jsconfig.json']) {
        const config = path.join(directory, name)
        if (!isFile(config)) continue
        const configs = load(fileInProject(root, config))
        const matching = configs.filter(c => c.files.has(file))
        return (matching.find(c => c.options.paths) ?? matching[0] ??
          configs.find(c => c.options.paths) ?? configs[0]).options
      }
      if (directory === root) break
    }
    return {}
  }
}

function aliasPaths(options, specifier) {
  const paths = options.paths ?? {}
  const key = Object.keys(paths).filter(pattern => {
    if (!pattern.includes('*')) return pattern === specifier
    const [prefix, suffix] = pattern.split('*')
    return specifier.startsWith(prefix) && specifier.endsWith(suffix)
  }).sort((a, b) => b.length - a.length)[0]
  if (!key) return []
  const [prefix, suffix = ''] = key.split('*')
  const wildcard = specifier.slice(prefix.length, specifier.length - suffix.length)
  return paths[key].map(target => path.resolve(
    options.baseUrl ?? options.pathsBasePath ?? path.dirname(options.configFilePath), target.replace('*', wildcard)))
}

export function createResolver(ts, root) {
  const optionsFor = projectOptions(ts, root)
  const unresolved = reason => ({ kind: 'unresolved', to: null, reason })
  const local = (file, typeOnly) => {
    if (!within(root, file) || !within(root, realpathSync(file))) return unresolved('Path escapes project root')
    if (!typeOnly && declaration.test(file)) return unresolved('Only a declaration exists, no runtime module')
    return { kind: 'local', to: relative(root, file) }
  }
  return (from, specifier, typeOnly, resource = false) => {
    if (isBuiltin(specifier) || specifier.startsWith('node:')) {
      return { kind: 'package', to: specifier, builtin: true }
    }
    if (/^(?:https?:|data:|blob:|\/\/)/i.test(specifier) || (resource && specifier.startsWith('#'))) {
      return { kind: 'external', to: specifier }
    }
    if (!specifier || specifier.includes('\0')) return unresolved('Invalid module name')
    const name = specifier.charAt(0) + specifier.slice(1).split(/[?#]/)[0]
    const file = path.join(root, from)
    const options = optionsFor(file)
    const bases = []
    if (name.startsWith('/')) {
      bases.push(path.resolve(root, '.' + name))
    } else if (name.startsWith('.') || resource) {
      bases.push(path.resolve(path.dirname(file), name))
    }
    if (!name.startsWith('.') && !name.startsWith('/')) {
      bases.push(...aliasPaths(options, name))
      if (options.baseUrl) bases.push(path.resolve(options.baseUrl, name))
    }
    for (const base of bases) {
      if (!within(root, base)) return unresolved('Path escapes project root')
      const candidate = findFile(base)
      if (candidate) return local(candidate, typeOnly)
    }
    if (name.startsWith('/')) {
      const publicFile = path.resolve(root, 'public', '.' + name)
      if (within(root, publicFile) && isFile(publicFile)) return local(publicFile, typeOnly)
      return { kind: 'external', to: specifier }
    }
    // TypeScript normally selects @types or the "types" export even when a runtime file
    // exists. Ask for the actual implementation before diagnosing a declaration-only edge.
    const resolve = (noDtsResolution) => ts.resolveModuleName(name, file, {
      ...options, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext,
      allowJs: true, resolveJsonModule: true, noDtsResolution,
      customConditions: [...new Set(['browser', ...(options.customConditions ?? [])])]
    }, ts.sys).resolvedModule
    let resolved = resolve(!typeOnly)
    if (!resolved && !name.startsWith('.') && resource !== 'asset') {
      // Non-code package exports, e.g. a CSS file, aren't resolved by TypeScript.
      try {
        const target = createRequire(file).resolve(name)
        if (path.isAbsolute(target)) resolved = { resolvedFileName: target, isExternalLibraryImport: true }
      } catch { /* report below, including an available declaration if applicable */ }
    }
    if (!resolved && !typeOnly) resolved = resolve(false)
    if (!resolved) return unresolved('Cannot resolve import')
    const target = resolved.resolvedFileName
    if (!typeOnly && declaration.test(target)) return unresolved('Only a declaration exists, no runtime module')
    if (!resolved.isExternalLibraryImport) return local(target, typeOnly)
    const pkg = packageName(name)
    return { kind: 'package', to: name, name: pkg, version: packageVersion(pkg, target) }
  }
}
