# Reuse the original feature

Start with the smallest client component that owns the requested behavior. Import it directly. Prefer passing props and wrapping context to replacing implementation modules. A standalone React subtree can still depend on a router, a global store, injected CSS or an authenticated service.

## Trace a callback

For a converter discovered in SwiftCalc, the original JSX has a required `calculate` prop. Inspect the actual site, then preview its wiring.

```sh
node "$HERO" bind --entry src/components/calculators/ConversionCalculator.tsx --export ConversionCalculator --usage src/App.tsx --line 124 --out demo-adapters/bindings.ts
```

Read the generated import and hook for network, identity and storage effects. Repeat with `--write` only after review. Bind works with unambiguous local imports and simple no-argument hooks. It can refuse multiple sites, inline lambdas, spreads or transformed values. Review its reasons. Preserve shared state and callback semantics in a small typed binding if hand wiring is required.

```ts
import { useCalculator } from '../src/hooks/useCalculator'

export function useDemoProps() {
  const { calculate } = useCalculator()
  return { calculate }
}
```

Pass `--bindings demo-adapters/bindings.ts`. For public static props use `--props demo-adapters/props.json` with a plain JSON object. Keep identifiers with leading zeros as strings. Dynamic props override static keys. Do not fabricate empty callbacks when the operation is the point of the demo.

## Wrap the host

Use `--adapter demo-adapters/Provider.tsx` to restore only the providers needed by the subtree. `useDemoProps` runs inside this tree. For example, a project editor that reads its identity and route from context can use a public workspace.

```tsx
import type { ReactNode } from 'react'
import { Workspace } from '../src/Workspace'
export { resetDemoState } from './projects'

export function DemoProvider({ children }: { children: ReactNode }) {
  const identity = { projectId: 'public-project', user: 'sample-editor', title: 'Studio Journal' }
  return <Workspace.Provider value={identity}>{children}</Workspace.Provider>
}
```

The optional `resetDemoState` is awaited before first mount and restart. Use it to clear **only** sample state. Invalidate outstanding requests and cancel writes on unmount. Without that export, restart resets the React tree only. Test rapid resets during pending writes and after a successful save.

## Replace a service at one import

For a remote persistence module, keep the original rendering, validation, calculation and export functions. Review the symbols from `inspect --json`. Mirror the public service contract including errors, cancellation, latency and reset behavior needed by the flow. List the changes in the handoff. A successful sample save can mean in-memory persistence for this tab only.

```json
{
  "modules": {
    "src/projects.ts": "demo-adapters/projects.ts"
  }
}
```

Use `--overrides demo-adapters/overrides.json` for inspect and run. Keys are resolved project paths or exact import specifiers such as a package or alias. Values point to real project files. Inspect the resulting imports and output. Never replace the entry or the requested computation. Prefer a project path for local modules imported in different ways. For essential server-only behavior, explain which live dependency prevents offline use.

## Build boundaries

- Add real host CSS with `--styles src/index.css`. Assets need bundler imports or self-contained data. Root-relative public assets can block extraction. Keep fonts and icons licensed and available locally.
- The default build reads the host Vite config and reuses selected plugins, aliases and CSS settings. `--portable-config` uses the React plugin instead. TypeScript, PostCSS and transitive package code may still execute. Review trusted project and scenario code before running it.
- Serve the production build in its own document. The guard changes network APIs throughout its window. Use a separate origin for storage or cookie isolation. An iframe at the same origin shares storage. Inspect built files for credentials and account data. The guard and browser checks are diagnostics, not a security sandbox.
