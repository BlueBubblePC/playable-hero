import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { relative, within } from './graph-resolver.mjs'

const excludeDirectory = /^(?:\.|node_modules$|vendor$|dist$|build$|out$|coverage$|storybook-static$|e2e$|tests?$|__tests__$|__mocks__$|__snapshots__$|generated$|__generated__$)/i
const excludeFile = /\.(?:d|test|spec|stories|story|generated|min|config)\.[cm]?[jt]sx?$/i
const source = /\.[cm]?[jt]sx?$/i
const style = /\.(?:css|s[ac]ss|less|styl)$/i
const words = text => text.normalize('NFKC')
  .replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
  .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
  .toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

// Walk breadth-first so a large nested workspace doesn't crowd out the app.
function collect(ts, root, scope, limitations) {
  const start = path.resolve(root, scope)
  if (path.isAbsolute(scope) || !within(root, start) || !within(root, realpathSync(start))) {
    throw new Error('--scope must be a project-relative file or directory inside the project.')
  }
  const queue = [start]
  const files = new Map()
  const sheets = new Set()
  let bytes = 0
  let skipped = false
  for (const filename of queue) {
    const stat = statSync(filename)
    if (stat.isDirectory()) {
      if (existsSync(path.join(filename, 'demo-manifest.json'))) continue
      for (const item of readdirSync(filename, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
        if (queue.length >= 25000) { skipped = true; break }
        if ((item.isDirectory() && !excludeDirectory.test(item.name)) ||
            (item.isFile() && (source.test(item.name) || style.test(item.name)))) {
          queue.push(path.join(filename, item.name))
        }
      }
      continue
    }
    if (!stat.isFile()) continue
    if (style.test(filename)) { sheets.add(filename); continue }
    if (!source.test(filename) || excludeFile.test(filename)) continue
    if (files.size >= 2000 || stat.size > 512 * 1024 || bytes + stat.size > 16 * 1024 * 1024) {
      skipped = true
      continue
    }
    bytes += stat.size
    files.set(filename, ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true))
  }
  if (skipped) limitations.push('Scan limit reached. Narrow --scope. At most 2,000 sources, 512 KiB per file and 16 MiB total are read.')
  return { files, sheets }
}

// Supply only the bounded local source set to TypeScript. No external libraries,
// compiler plugins, project hooks or framework configuration are executed.
function pathOptions(ts, root) {
  const queue = ['tsconfig.json', 'jsconfig.json'].map(file => path.join(root, file))
  const visited = new Set()
  let baseUrl
  const host = {
    ...ts.sys, readDirectory: () => [], onUnRecoverableConfigFileDiagnostic() {},
    readFile(name) {
      if (!within(root, name) || !existsSync(name) || !within(root, realpathSync(name))) return
      const stat = statSync(name)
      if (stat.isFile() && stat.size < 256 * 1024) return ts.sys.readFile(name)
    },
  }
  for (const filename of queue) {
    if (visited.size >= 16) break
    if (visited.has(filename)) continue
    visited.add(filename)
    const config = ts.getParsedCommandLineOfConfigFile(filename, {}, host)
    if (!config) continue
    const { options, projectReferences = [] } = config
    if (options.paths) {
      return { paths: options.paths, baseUrl: options.baseUrl, pathsBasePath: options.pathsBasePath }
    }
    baseUrl ??= options.baseUrl
    for (const reference of projectReferences) queue.push(ts.resolveProjectReferencePath(reference))
  }
  return { baseUrl }
}

function localProgram(ts, root, files) {
  const directories = new Set([root])
  for (const file of files.keys()) {
    for (let dir = path.dirname(file); !directories.has(dir); dir = path.dirname(dir)) directories.add(dir)
  }
  const options = {
    ...pathOptions(ts, root),
    noLib: true, noEmit: true, types: [], allowJs: true, jsx: ts.JsxEmit.Preserve,
    target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  }
  const host = {
    ...ts.createCompilerHost(options),
    getCurrentDirectory: () => root,
    fileExists: name => files.has(name),
    directoryExists: name => directories.has(name),
    getDirectories: () => [],
    readFile: name => files.get(name)?.text,
    getSourceFile: name => files.get(name),
    realpath: name => name,
  }
  return ts.createProgram([...files.keys()], options, host)
}

function findSheet(options, importer, specifier, sheets) {
  const candidates = [path.resolve(path.dirname(importer), specifier)]
  if (options.baseUrl) candidates.push(path.resolve(options.baseUrl, specifier))
  for (const [alias, paths] of Object.entries(options.paths ?? {})) {
    if (!Array.isArray(paths)) continue
    const [prefix, suffix] = alias.split('*')
    if (suffix === undefined ? alias !== specifier : !specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue
    const part = specifier.slice(prefix.length, specifier.length - (suffix?.length ?? 0))
    for (const name of paths) {
      if (typeof name !== 'string') continue
      candidates.push(path.resolve(options.baseUrl ?? options.pathsBasePath, name.replace('*', part)))
    }
  }
  return candidates.find(candidate => sheets.has(candidate))
}

function lineOf(node) {
  const file = node.getSourceFile()
  return file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
}

function unalias(ts, checker, symbol) {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}

function implementation(ts, checker, statement) {
  let node = statement
  let props
  let marked = false
  for (let depth = 0; node && depth < 10; depth++) {
    if (ts.isVariableDeclaration(node)) {
      if (node.type && ts.isTypeReferenceNode(node.type) && /(?:^|\.)(?:FC|FunctionComponent|ComponentType)$/.test(node.type.typeName.getText())) {
        props ??= node.type.typeArguments?.[0]
        marked = true
      }
      node = node.initializer
    } else if (ts.isExportAssignment(node) || ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      node = node.expression
    } else if (ts.isIdentifier(node)) {
      node = unalias(ts, checker, checker.getSymbolAtLocation(node))?.valueDeclaration
    } else if (ts.isCallExpression(node) && /(?:^|\.)(?:memo|forwardRef)$/.test(node.expression.getText())) {
      const forwardRef = node.expression.getText().endsWith('forwardRef')
      props ??= node.typeArguments?.[forwardRef ? 1 : 0]
      marked = true
      node = node.arguments[0]
    } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) {
      if (!node.body) return
      const parameter = node.parameters[0]
      return { node, marked, parameter, props: props ?? parameter?.type }
    } else return
  }
}

function describeProps(ts, checker, implementation) {
  const { props, parameter } = implementation
  if (!props && !parameter) return []
  const type = props ? checker.getTypeFromTypeNode(props) : checker.getTypeAtLocation(parameter)
  const result = []
  for (const symbol of checker.getPropertiesOfType(type).slice(0, 60)) {
    const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0]
    if (!declaration || !/^[$_\p{L}][\w$\p{L}-]*$/u.test(symbol.name)) continue
    const value = checker.getTypeOfSymbolAtLocation(symbol, declaration)
    // Keep literal data and JSX attribute expressions out of the discovery report.
    let description = checker.typeToString(value, declaration)
    if (description.includes('{}') && declaration.type) {
      description = ts.createPrinter({ removeComments:true }).printNode(ts.EmitHint.Unspecified, declaration.type, declaration.getSourceFile())
    }
    description = description.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, 'string').slice(0, 240)
    result.push({
      name: symbol.name, required: !(symbol.flags & ts.SymbolFlags.Optional),
      type: description, callback: value.getCallSignatures().length > 0,
    })
  }
  if (!result.length && parameter && ts.isObjectBindingPattern(parameter.name)) {
    for (const binding of parameter.name.elements.slice(0, 60)) {
      const name = binding.propertyName ?? binding.name
      if (ts.isIdentifier(name) && !binding.dotDotDotToken) {
        result.push({ name: name.text, required: !binding.initializer, type: 'unknown', callback: false })
      }
    }
  }
  return result
}

function rank(ts, checker, candidate, terms, implementation) {
  const { node, marked } = implementation
  const { entry, exportName, componentName, evidence, usages } = candidate
  let jsx = false
  let matchLine
  const covered = new Set()
  const seenInitializers = new Set()
  function match(text) {
    const tokens = words(text)
    let count = 0
    for (const term of terms) {
      if (!tokens.some(token => token.includes(term)) && tokens.join('') !== term) continue
      covered.add(term)
      count++
    }
    return count
  }
  function inspect(node, referenced = false) {
    if (!referenced && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))) jsx = true
    if (!referenced && ts.isCallExpression(node) && /(?:^|\.)createElement$/.test(node.expression.getText())) jsx = true
    if (terms.length) {
      // A control often renders options declared outside its function. Follow
      // one local reference without copying any data values into the report.
      if (!referenced && ts.isIdentifier(node) && seenInitializers.size < 32) {
        const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration
        const initial = declaration?.initializer
        if (initial && ts.isVariableDeclaration(declaration) && initial.getSourceFile() === node.getSourceFile() &&
            ts.isVariableStatement(declaration.parent.parent) && ts.isSourceFile(declaration.parent.parent.parent) &&
            !seenInitializers.has(initial)) {
          seenInitializers.add(initial)
          inspect(initial, true)
        }
      }
      if (ts.isJsxText(node) && match(node.text)) matchLine ??= lineOf(node)
      if (ts.isStringLiteralLike(node)) {
        let parent = node.parent
        while (ts.isConditionalExpression(parent) || ts.isParenthesizedExpression(parent)) parent = parent.parent
        if (ts.isJsxExpression(parent)) parent = parent.parent
        const visible = ts.isJsxElement(parent) || (referenced && ts.isVariableDeclaration(parent)) ||
          (ts.isJsxAttribute(parent) && /^(?:placeholder|title|alt|aria-label|label|caption)$/.test(parent.name.getText())) ||
          (ts.isPropertyAssignment(parent) && /^(?:name|label|title|caption)$/.test(parent.name.getText()))
        if (visible && match(node.text)) matchLine ??= lineOf(node)
      }
    }
    ts.forEachChild(node, child => inspect(child, referenced))
  }
  inspect(node.body)
  if (!jsx && !marked) return
  if (exportName !== 'default' && /^[a-z]/.test(exportName) && !marked && !usages.length) return
  evidence.push(jsx ? 'Renders JSX or React elements' : 'Declared React component')
  let score = Math.min(usages.length, 5) * 2
  if (usages.length) evidence.push(usages.length === 1 ? 'Used at one JSX location' : `Used at ${usages.length} JSX locations`)
  if (terms.length) {
    if (matchLine) {
      score += 35
      evidence.push(`Matches interface text near line ${matchLine}`)
    }
    const name = exportName === 'default' || exportName === componentName ? componentName : componentName + ' ' + exportName
    const matches = match(name)
    if (matches) {
      score += 40 * matches
      if ([componentName, exportName].some(n => words(n).join('') === terms.join(''))) score += 80
      evidence.push('Matches the component name')
    }
    const pathMatches = match(entry.replace(/\.[^.]+$/, ''))
    if (pathMatches) {
      score += 12 * pathMatches
      evidence.push('Matches the file path')
    }
    if (!covered.size) return
    score += 100 * covered.size
  }
  return score
}

export async function discover({ projectRoot, query = '', limit = 12, scope = '.' }) {
  if (!projectRoot) throw new Error('Specify a project root.')
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('--limit must be an integer from 1 to 50.')
  const root = realpathSync(projectRoot)
  const ts = createRequire(path.join(root, 'package.json'))('typescript')
  const limitations = [
    'Search matches local function components and direct JSX references within the scanned scope.',
    'Prop hints omit external library types. Check the declaration and usage before supplying bindings.',
    'Each result shows up to 30 usage locations and 60 props. Spread attributes may supply other props.',
  ]
  const { files, sheets } = collect(ts, root, scope, limitations)
  const program = localProgram(ts, root, files)
  const checker = program.getTypeChecker()
  const terms = [...new Set(words(query))].slice(0, 32)
  const styles = new Set()
  const references = new Map()
  const candidates = []
  for (const [filename, file] of files) {
    const entry = relative(root, filename)
    const appRoot = /^(?:main|app|_app|index|layout|root|entry-client)\.[cm]?[jt]sx?$/i.test(path.basename(entry))
    function visit(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const symbol = unalias(ts, checker, checker.getSymbolAtLocation(node.tagName))
        if (symbol?.valueDeclaration) {
          if (!references.has(symbol)) references.set(symbol, [])
          const props = node.attributes.properties.filter(ts.isJsxAttribute).map(a => a.name.getText())
          references.get(symbol).push({ file: entry, line: lineOf(node), props })
        }
      }
      if (appRoot && ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        const name = node.moduleSpecifier.text
        if (style.test(name) && !/\.module\./i.test(name)) {
          const target = findSheet(program.getCompilerOptions(), filename, name, sheets)
          if (target) styles.add(relative(root, target))
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  for (const [filename, file] of files) {
    const module = checker.getSymbolAtLocation(file)
    if (!module) continue
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = unalias(ts, checker, exported)
      const declaration = symbol?.valueDeclaration
      if (!declaration || declaration.getSourceFile() !== file) continue
      const impl = implementation(ts, checker, declaration)
      if (!impl) continue
      const entry = relative(root, filename)
      const componentName = impl.node.name?.text ?? declaration.name?.text ?? path.parse(entry).name
      const candidate = {
        entry, exportName: exported.name, componentName, line: lineOf(declaration), evidence: [],
        usages: (references.get(symbol) ?? []).slice(0, 30),
      }
      const score = rank(ts, checker, candidate, terms, impl)
      if (score !== undefined) candidates.push({ candidate, score, impl })
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.candidate.entry.localeCompare(b.candidate.entry, 'en') ||
    a.candidate.line - b.candidate.line)
  return {
    candidates: candidates.slice(0, limit).map(({ candidate, impl }) =>
      ({ ...candidate, props: describeProps(ts, checker, impl) })),
    styles: [...styles], scanned: files.size, limitations,
  }
}
