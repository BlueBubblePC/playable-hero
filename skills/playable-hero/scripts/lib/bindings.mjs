import { realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createResolver, fileInProject, fileKind, relative, within } from './graph-resolver.mjs'

const identifier = /^[a-zA-Z_$][a-zA-Z_$0-9]*$/
const hookName = /^use[A-Z0-9]/

// Use the same config, path aliases and project references as the dependency
// graph. Only local implementations may participate in symbol tracing.
function localProgram(ts, root, names, resolve) {
  const options = {
    allowJs: true, noLib: true, types: [], noEmit: true, jsx: ts.JsxEmit.Preserve,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ESNext
  }
  const host = ts.createCompilerHost(options)
  const local = file => within(root, file) && !relative(root, file).split('/').includes('node_modules')
  const load = host.getSourceFile
  host.getSourceFile = (file, ...args) => {
    if (!local(file)) return
    const stat = statSync(file, { throwIfNoEntry: false })
    if (!stat?.isFile() || !local(realpathSync(file))) return
    return load(file, ...args)
  }
  host.resolveModuleNames = (specifiers, importer) => specifiers.map(name => {
    if (path.isAbsolute(name) || /[?#\\]/.test(name.slice(1))) return
    const hit = resolve(relative(root, importer), name, false)
    if (hit.kind !== 'local' || fileKind(hit.to) !== 'source') return
    const file = path.resolve(root, hit.to)
    if (!local(file) || !local(realpathSync(file))) return
    return { resolvedFileName: file, extension: path.extname(file), isExternalLibraryImport: false }
  })
  return ts.createProgram(names, options, host)
}

export function inferBindings({ projectRoot, entry, exportName = 'default', usage, usageLine, outputPath }) {
  const report = { code: null, props: [], reasons: [], hooks: [], line: null }
  const refuse = message => ({ ...report, reasons: [message] })
  const root = realpathSync(projectRoot)
  const input = fileInProject(root, usage)
  const feature = fileInProject(root, entry)
  const output = path.resolve(root, outputPath)
  if (!within(root, output) || !/\.tsx?$/.test(output) || [feature, input].includes(output)) {
    return refuse('Choose a separate .ts or .tsx file inside the project for the bindings.')
  }
  if (usageLine != null && (!Number.isInteger(Number(usageLine)) || Number(usageLine) < 1)) {
    return refuse('Select a positive, one-based JSX opening line.')
  }
  const ts = createRequire(path.join(root, 'package.json'))('typescript')
  const resolve = createResolver(ts, root)
  const program = localProgram(ts, root, [input, feature], resolve)
  const source = program.getSourceFile(input)
  if (!source || !program.getSourceFile(feature) || program.getSyntacticDiagnostics().length) {
    return refuse('Check JSX and local module syntax before inferring bindings.')
  }
  const checker = program.getTypeChecker()
  const symbol = node => checker.getSymbolAtLocation(node)
  const imports = new Map()
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) || !node.importClause || node.importClause.isTypeOnly) continue
    const module = symbol(node.moduleSpecifier)
    const target = module?.valueDeclaration
    if (!target || !ts.isSourceFile(target) || target === source || target.fileName === output) continue
    const register = (name, imported) => {
      const ref = symbol(name)
      if (!ref || !(ref.flags & ts.SymbolFlags.Alias) || ref.declarations?.length !== 1) return
      const origin = checker.getAliasedSymbol(ref)
      if (!(origin.flags & ts.SymbolFlags.Value) || origin.valueDeclaration?.getSourceFile() !== target) return
      if (origin.valueDeclaration.flags & ts.NodeFlags.Ambient) return
      imports.set(ref, { name: name.text, imported, target })
    }
    const { name, namedBindings } = node.importClause
    if (name) register(name, 'default')
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const item of namedBindings.elements) {
        if (!item.isTypeOnly) register(item.name, (item.propertyName || item.name).text)
      }
    }
  }

  const sites = []
  function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && ts.isIdentifier(node.tagName)) {
      const component = imports.get(symbol(node.tagName))
      if (component?.target.fileName === feature && component.imported === exportName) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1
        if (usageLine == null || Number(usageLine) === line) sites.push({ node, line })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  if (!sites.length) return refuse('No matching JSX usage. Check the line, export and direct local import. Shadowed names are excluded.')
  if (sites.length > 1) return refuse('Multiple matching JSX usages. Select one opening line with --line.')
  const { node, line } = sites[0]
  report.line = line
  if (ts.isJsxOpeningElement(node) && node.parent.children.some(child => !ts.isJsxText(child) || child.text.trim())) {
    return refuse('JSX children need an explicit adapter.')
  }
  if (!node.attributes.properties.length) return refuse('This usage passes no props. Mount the feature directly.')

  const owner = ts.findAncestor(node, ts.isFunctionLike)
  const required = new Set()
  const calls = new Map()
  const bindings = []
  // Const protects the name, not the object. A mutated or forwarded hook
  // result is no longer provably equivalent to a fresh call in the adapter.
  function simpleReadsOnly(variable) {
    const ref = symbol(variable.name)
    function unsafe(n) {
      if (!ts.isIdentifier(n) || n === variable.name || n.text !== variable.name.text || symbol(n) !== ref) {
        return ts.forEachChild(n, unsafe)
      }
      const parent = n.parent
      if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) return false
      return !(ts.isPropertyAccessExpression(parent) && parent.expression === n && ts.isJsxExpression(parent.parent))
    }
    return !unsafe(owner.body)
  }
  function localConstant(id) {
    const ref = symbol(id)
    const decl = ref?.valueDeclaration
    if (!decl || ref.declarations.length !== 1 || !owner?.body) return
    const variable = ts.isBindingElement(decl) ? decl.parent.parent : decl
    if (!ts.isVariableDeclaration(variable) || !(variable.parent.flags & ts.NodeFlags.Const) ||
        variable.parent.parent.parent !== owner.body || variable.end >= id.getStart()) return
    return decl
  }
  function resolveProp(expr) {
    if (ts.isIdentifier(expr)) {
      const callback = imports.get(symbol(expr))
      if (callback && !hookName.test(callback.name) && !hookName.test(callback.imported) &&
          checker.getTypeAtLocation(expr).getCallSignatures().length) {
        required.add(callback)
        return { callback }
      }
    }
    let field, initializer
    if (ts.isPropertyAccessExpression(expr) && !expr.questionDotToken && ts.isIdentifier(expr.expression)) {
      const decl = localConstant(expr.expression)
      if (!decl || !ts.isVariableDeclaration(decl) || !simpleReadsOnly(decl)) return
      initializer = decl.initializer
      field = expr.name.text
    } else if (ts.isIdentifier(expr)) {
      const decl = localConstant(expr)
      if (!decl || !ts.isBindingElement(decl) || decl.dotDotDotToken || decl.initializer ||
          !ts.isObjectBindingPattern(decl.parent) || !ts.isIdentifier(decl.propertyName || decl.name)) return
      field = (decl.propertyName || decl.name).text
      initializer = decl.parent.parent.initializer
      if (initializer && ts.isIdentifier(initializer)) {
        const state = localConstant(initializer)
        if (!state || !ts.isVariableDeclaration(state) || !simpleReadsOnly(state)) return
        initializer = state.initializer
      }
    }
    if (!initializer || !ts.isCallExpression(initializer) || initializer.questionDotToken ||
        initializer.arguments.length || initializer.typeArguments || !ts.isIdentifier(initializer.expression)) return
    const hook = imports.get(symbol(initializer.expression))
    if (!hook || !hookName.test(hook.name) ||
        !(hook.imported === 'default' || hookName.test(hook.imported))) return
    const signatures = checker.getTypeAtLocation(initializer.expression).getCallSignatures()
    if (!signatures.some(s => s.minArgumentCount === 0) || !identifier.test(field) ||
        !checker.getTypeAtLocation(initializer).getProperty(field)) return
    required.add(hook)
    calls.set(initializer, hook)
    return { call: initializer, field }
  }

  for (const attr of node.attributes.properties) {
    if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) return refuse('Spread and namespaced props need explicit bindings.')
    const prop = attr.name.text
    if (!identifier.test(prop) || ['key', 'ref', '__proto__'].includes(prop) || report.props.includes(prop)) {
      return refuse('Duplicate, special or non-identifier JSX props need explicit bindings.')
    }
    report.props.push(prop)
    const value = attr.initializer
    if (!value || !ts.isJsxExpression(value) || !value.expression ||
        !(ts.isIdentifier(value.expression) || ts.isPropertyAccessExpression(value.expression))) {
      return refuse('Prop ' + prop + ' uses a literal or computed expression. Supply an explicit public value.')
    }
    const binding = resolveProp(value.expression)
    if (!binding) return refuse('Cannot trace prop ' + prop + ' to an unmodified local zero-argument hook result or an imported callback. Supply explicit bindings.')
    bindings.push({ prop, ...binding })
  }

  const lines = ['// Review hook effects and provider requirements before mounting.']
  for (const { name, imported, target } of required) {
    if (!identifier.test(imported) || !identifier.test(name) || name === 'useDemoProps' || /^demoState\d+$/.test(name)) {
      return refuse('An import name conflicts with the generated module. Supply explicit bindings.')
    }
    // The generated file may sit outside the app tsconfig's include glob.
    // Rebase on the resolved implementation, and check for sibling collisions.
    const rel = relative(path.dirname(output), target.fileName)
      .replace(/\.tsx?$/, '').replace(/\.([mc])ts$/, '.$1js')
    const from = rel.startsWith('../') || rel.startsWith('./') ? rel : './' + rel
    const emitted = resolve(relative(root, output), from, false)
    if (emitted.kind !== 'local' || emitted.to !== relative(root, target.fileName)) {
      return refuse('The relative import for ' + name + ' is ambiguous at the output location.')
    }
    const clause = imported === 'default' ? name : '{ ' + imported + (name === imported ? '' : ' as ' + name) + ' }'
    lines.push('import ' + clause + ' from ' + JSON.stringify(from))
  }
  lines.push('', 'export function useDemoProps() {')
  // A hook referenced by several props still runs once. Preserve the original
  // order of independent hook calls even when JSX lists props in reverse.
  const slots = new Map()
  for (const [call, hook] of [...calls].sort(([a], [b]) => a.pos - b.pos)) {
    const slot = 'demoState' + (slots.size + 1)
    slots.set(call, slot)
    report.hooks.push(hook.name)
    lines.push('  const ' + slot + ' = ' + hook.name + '()')
  }
  lines.push('  return {')
  for (const { prop, callback, call, field } of bindings) {
    lines.push('    ' + prop + ': ' + (callback ? callback.name : slots.get(call) + '.' + field) + ',')
  }
  lines.push('  }', '}', '')
  report.code = lines.join('\n')
  return report
}
