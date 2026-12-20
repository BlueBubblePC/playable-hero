export function entryHtml(license) {
  const notice = license.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="playable-hero">
  <link rel="icon" href="data:,">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob: ws: wss:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'">
  <title>Interactive demo</title>
</head>
<body style="margin:0"><div id="playable-root"></div><script type="module" src="./main.tsx"></script>
<template id="playable-hero-license">${notice}</template></body>
</html>
`
}

export function entrySource({exportName, feature, provider, bindings, props, styles, adapted}) {
  const featureName = exportName === 'default' ? 'Feature' : '{ ' + exportName + ' as Feature }'
  const mounted = provider ? '<Adapter.DemoProvider><DemoFeature /></Adapter.DemoProvider>' : '<DemoFeature />'
  const imports = [
    ...styles.map(style => 'import ' + JSON.stringify(style)),
    'import ' + featureName + ' from ' + JSON.stringify(feature),
    provider && 'import * as Adapter from ' + JSON.stringify(provider),
    bindings && 'import { useDemoProps } from ' + JSON.stringify(bindings),
  ].filter(Boolean)
  return `/// <reference types="vite/client" />
import './network-guard'
import { useEffect, useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
${imports.join('\n')}

function DemoFeature() {
  const props = ${JSON.stringify(props, null, 2)} satisfies Partial<ComponentProps<typeof Feature>>
  ${bindings ? 'const dynamic = useDemoProps()' : ''}
  return <Feature {...props}${bindings ? ' {...dynamic}' : ''} />
}

async function reset() {
  ${provider ? "const hook = Reflect.get(Adapter, 'resetDemoState')\n  if (typeof hook === 'function') await hook()" : '// Remounting resets React tree state.'}
}

function Playground() {
  const [request, restart] = useState(0)
  const [phase, setPhase] = useState<'pending' | 'ready' | 'error'>('pending')
  const [message, setMessage] = useState('')
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    const note = () => setBlocked(true)
    window.addEventListener('playable-hero:network-blocked', note)
    if (window.__PLAYABLE_HERO_NETWORK__?.length) note()
    return () => window.removeEventListener('playable-hero:network-blocked', note)
  }, [])
  useEffect(() => {
    let current = true
    void reset().then(() => {
      if (current) setPhase('ready')
    }).catch((error: unknown) => {
      if (!current) return
      setMessage(error instanceof Error ? error.message : 'Could not reset this demo.')
      setPhase('error')
    })
    return () => { current = false }
  }, [request])
  return <div data-playable-hero="isolated-feature">
    <header style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:12,
      padding:'10px 16px', font:'14px system-ui', borderBottom:'1px solid #d8dce5', background:'#fff', color:'#191c22'}}>
      <span>Interactive demo${adapted ? ' · Sample environment' : ''}</span>
      <button type="button" disabled={phase === 'pending'} onClick={() => {
        setPhase('pending')
        restart(value => value + 1)
      }}>Restart demo</button>
    </header>
    {blocked && <p role="alert">This preview tried to contact a service. A local data adapter is needed for that action.</p>}
    {phase === 'pending' && <p role="status">Preparing demo…</p>}
    {phase === 'error' && <p role="alert">{message}</p>}
    {phase === 'ready' && <div data-playable-hero-feature key={request}>${mounted}</div>}
  </div>
}

const mount = document.getElementById('playable-root')
if (!mount) throw new Error('Missing playground mount')
createRoot(mount).render(<Playground />)
`
}

export function instructions(m) {
  const lines = [
    '# Interactive demo',
    '',
    'This entry imports ' + m.exportName + ' from ' + m.entry + '. Keep this source in the original project. Serve the built dist directory separately.',
    '',
    '## Check and build from the project root',
    '',
    '```sh', m.commands.typecheck, m.commands.build, m.commands.preview, '```',
    '',
    'For development run `' + m.commands.dev + '`. The type checker resolves explicitly adapted imports through the target TypeScript compiler. A plain tsc run can resolve the discarded implementations instead.',
    '',
    '## Integration',
    '',
    'Use an iframe or a separate document. The network guard changes APIs for the entire document. Importing main.tsx or network-guard.ts into your app window would interfere with its requests.',
    '',
    '```html',
    '<iframe title="Interactive demo" src="/demo/" width="100%" height="680"></iframe>',
    '```',
    '',
    'Replace /demo/ with your static host path. Keep applicable upstream license notices. The diagnostic guard intercepts common network APIs and records attempts in window.__PLAYABLE_HERO_NETWORK__. It cannot sandbox untrusted code.',
    '',
    '## License notices',
    '',
    'Keep LICENSE.playable-hero with the generated Playable Hero wrapper code. The page includes its MITNC-1.0 notice in a template named playable-hero-license. Keep that notice intact when sharing the build or an HTML export. Your feature and third-party components retain their own licenses. Supply their applicable notices separately.',
    '',
    '## Source and sample environment',
    '',
    '- Build configuration ' + (m.hostConfig ?? 'portable React plugin'),
    '- Provider ' + (m.adapter ?? 'none'),
    '- Dynamic props hook ' + (m.bindings ?? 'none'),
    '- Public JSON props ' + (m.propsSource ?? 'none'),
    '- Extra styles ' + (m.styles.join(', ') || 'none'),
    ...m.replacements.map(({original,replacement}) => '- Replaced ' + original + ' with ' + replacement),
    '',
    'The hook useDemoProps runs within DemoProvider and can supply callbacks or controlled values. Hook values override static props. An optional resetDemoState export from the provider resets external sample state before initial mount and Restart. Without that hook Restart resets React tree state only.',
    '',
    'Inspect analysis.json and demo-manifest.json before distributing. Confirm public props and adapters are appropriate to share. Review host plugins before running builds. Use verify-demo.mjs with the same interaction and actual outputs in the source and this static build. Behavior remains unverified until that check passes.',
  ]
  return lines.join('\n') + '\n'
}
