// Keep locations on the original source text, including CSS comments and whitespace.
export function scanStyle(file, text, edge, finding) {
  if (!/\.module\./i.test(file) || /:global\b/.test(text)) {
    finding(0, 'css-global', 'review', 'Check the CSS cascade and stylesheet order in the demo.')
  }
  const tokens = /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s);]+))|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi
  for (const match of text.matchAll(tokens)) {
    const specifier = match.slice(1).find(value => value !== undefined)?.trim()
    if (!specifier || /^(?:data:|#)/i.test(specifier)) continue
    edge(match.index, specifier, [], false, /^@import/i.test(match[0]) ? 'style' : 'asset')
  }
}

export function scanSource(ts, filename, text, edge, finding) {
  const ast = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true)
  const review = (node, kind, message) => finding(node.getStart(ast), kind, 'review', message)
  const dynamic = node => finding(node.getStart(ast), 'dynamic-import', 'blocker',
    'Computed module path. Replace this module with an adapter or use a literal import.')
  function declaration(node) {
    const clause = node.importClause ?? node.exportClause
    const bindings = clause?.namedBindings ?? clause
    const elements = bindings?.elements
    const symbols = []
    if (node.importClause?.name) symbols.push('default')
    if (elements) {
      for (const element of elements) {
        if (!element.isTypeOnly) symbols.push((element.propertyName ?? element.name).text)
      }
    } else if (node.exportClause || ts.isExportDeclaration(node) || clause?.namedBindings) {
      symbols.push('*')
    }
    const typeOnly = !!(clause?.isTypeOnly || node.isTypeOnly || (elements?.length && !symbols.length))
    edge(node.getStart(ast), node.moduleSpecifier.text, symbols, typeOnly)
  }
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      declaration(node)
      return
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const target = node.moduleReference.expression
      if (ts.isStringLiteralLike(target)) edge(node.getStart(ast), target.text, ['*'], node.isTypeOnly)
      return
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteralLike(node.argument.literal)) {
      edge(node.getStart(ast), node.argument.literal.text, [], true)
      return
    }
    if (ts.isTypeNode(node)) return
    if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) &&
        node.expression.text === 'use server') {
      finding(node.getStart(ast), 'server', 'blocker', 'Server action. Substitute its containing module.')
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.text
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && name === 'require')) {
        const target = node.arguments[0]
        if (target && ts.isStringLiteralLike(target)) edge(node.getStart(ast), target.text, ['*'])
        else dynamic(node)
      } else if (name === 'glob' && callee.getText(ast) === 'import.meta.glob') {
        dynamic(node)
      } else if (name === 'useContext' || name === 'createContext') {
        review(node, 'context', 'Check the required provider and its initial value.')
      } else if (/^(?:useRouter|useNavigate|useLocation|useParams|useSearchParams|usePathname)$/.test(name)) {
        review(node, 'routing', 'Provide router state or a navigation adapter.')
      } else if (name === 'fetch' || name === 'sendBeacon') {
        review(node, 'network', 'Use a local fixture or adapter for this request.')
      }
    }
    if (ts.isNewExpression(node)) {
      const name = node.expression.getText(ast)
      if (['XMLHttpRequest', 'WebSocket', 'EventSource'].includes(name)) {
        review(node, 'network', 'Supply local data for the network connection.')
      }
      if (name === 'URL' && node.arguments?.[1]?.getText(ast) === 'import.meta.url') {
        const target = node.arguments[0]
        if (ts.isStringLiteralLike(target)) edge(node.getStart(ast), target.text, [], false, 'asset')
        else dynamic(node)
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (/\.Provider$/.test(node.tagName.getText(ast))) review(node, 'context', 'Check the provider value.')
    }
    if (ts.isJsxAttribute(node) && /^(?:src|poster|srcSet|href)$/.test(node.name.getText(ast))) {
      const value = node.initializer && ts.isJsxExpression(node.initializer)
        ? node.initializer.expression : node.initializer
      if (value && ts.isStringLiteralLike(value) && /^\/(?!\/)/.test(value.text) &&
          (node.name.getText(ast) !== 'href' || /\.\w+(?:[?#]|$)/.test(value.text))) {
        review(value, 'public-asset', 'Check this root-relative URL against the demo public directory.')
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const name = node.name?.text ?? node.argumentExpression?.text
      if (name === 'env' && ['process', 'import.meta'].includes(node.expression.getText(ast))) {
        review(node, 'environment', 'Check environment dependencies. Keep secrets out of the browser.')
      } else if (name === 'cookie' && node.expression.getText(ast) === 'document') {
        review(node, 'storage', 'Check how authentication and cookies affect the initial state.')
      }
    }
    if (ts.isIdentifier(node)) {
      if (['localStorage', 'sessionStorage', 'indexedDB'].includes(node.text)) {
        review(node, 'storage', 'Check persisted state and isolate demo writes.')
      } else if (['document', 'window', 'navigator', 'matchMedia', 'ResizeObserver', 'IntersectionObserver'].includes(node.text)) {
        finding(node.getStart(ast), 'browser', 'info', `Requires the browser API ${node.text}.`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
}
