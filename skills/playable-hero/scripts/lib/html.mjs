import { createRequire } from 'node:module'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { inspectRun } from './pipeline.mjs'
import { hash, newTarget, projectFile, slash } from './local.mjs'
import { verifyLocalFile } from '../verify-demo.mjs'

const unsupported='Single-file export needs one JavaScript entry, optional local styles and no other files. Serve the existing dist/ instead.'
const escapeHTML=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

// Only handle the Vite markup emitted by this Skill. Avoid rewriting chunks,
// asset paths or imports. A deployment with multiple files can use dist/.
export function inlineBuild(ts, files, notices) {
  const pending=new Set(files.keys())
  let html=files.get('index.html')
  pending.delete('index.html')
  if (!html || !html.includes('name="generator" content="playable-hero"')) throw new Error(unsupported)
  if (notices) {
    if (!html.includes('</body>')) throw new Error(unsupported)
    html=html.replace('</body>',()=>'<template id="third-party-notices">'+escapeHTML(notices)+'</template></body>')
  }
  function take(name, extension) {
    if (!name.startsWith('assets/') || !name.endsWith(extension) || !pending.delete(name)) throw new Error(unsupported)
    return files.get(name)
  }
  let scripts=0
  html=html.replace(/<script type="module"(?: crossorigin)? src="\.\/([^"]+)"><\/script>/g,(_,file)=>{
    const js=take(file,'.js')
    if (++scripts>1 || /<\/script\b/i.test(js)) throw new Error(unsupported)
    const ast=ts.createSourceFile(file,js,ts.ScriptTarget.Latest,false,ts.ScriptKind.JS)
    function external(node) {
      if (ts.isImportDeclaration(node) || ts.isMetaProperty(node) && node.keywordToken===ts.SyntaxKind.ImportKeyword ||
          ts.isExportDeclaration(node) && node.moduleSpecifier ||
          ts.isCallExpression(node) && node.expression.kind===ts.SyntaxKind.ImportKeyword) return true
      return ts.forEachChild(node,external)
    }
    if (external(ast)) throw new Error(unsupported)
    return '<script type="module">'+js+'</script>'
  })
  html=html.replace(/<link rel="stylesheet"(?: crossorigin)? href="\.\/([^"]+)"\s*\/?>/g,(_,file)=>{
    const css=take(file,'.css')
    if (/<\/style\b|@import\b|url\(\s*(?!["']?(?:data:|#))/i.test(css)) throw new Error(unsupported)
    return '<style>'+css+'</style>'
  })
  if (scripts!==1 || pending.size) throw new Error(unsupported)
  return html
}

export async function exportHtml(projectRoot,{dir,out,notices,timeoutMs}) {
  if (!dir || !out?.endsWith('.html')) throw new Error('Specify --dir RUN and --out NEW_FILE.html.')
  const root=await realpath(resolve(projectRoot))
  const target=await newTarget(root,out)
  const fresh=async()=>{
    const state=await inspectRun(root,dir)
    if (state.status!=='verified') throw new Error('Export requires a fresh verified run. Current status '+state.status)
  }
  await fresh()
  const load=async file=>readFile(await projectFile(root,join(dir,file)),'utf8')
  const run=JSON.parse(await load('run.json'))
  const comparison=JSON.parse(await load('comparison.json'))
  if (!comparison.passed || !run.comparison?.passed) throw new Error('Missing a passing comparison.')
  if ([join(root,dir,'dist'),run.sourceBuild && join(root,run.sourceBuild.directory)].some(base=>base && target.startsWith(base+sep))) {
    throw new Error('Export outside both static build directories to preserve their fingerprints.')
  }
  const ts=createRequire(join(root,'package.json'))('typescript')
  const files=new Map()
  for (const {path,sha256} of run.artifact.files) {
    if (!/\.(?:html|js|css)$/.test(path)) throw new Error(unsupported)
    const text=await load(join('dist',path))
    if (hash(text)!==sha256) throw new Error('Static file changed while exporting '+path)
    files.set(path,text)
  }
  const noticeText=notices && await readFile(await projectFile(root,notices),'utf8')
  const html=inlineBuild(ts,files,noticeText)
  const temp=await mkdtemp(join(root,'.playable-html-'))
  try {
    const file=join(temp,'preview.html')
    await writeFile(file,html,{flag:'wx',mode:0o600})
    const result=await verifyLocalFile({projectRoot:root,htmlPath:relative(root,file),
      scenarioPath:comparison.scenario,expectedOutputs:comparison.source.outputs,timeoutMs})
    if (result.passed) {
      await fresh()
      await writeFile(await newTarget(root,out,true),html,{flag:'wx',mode:0o600})
    }
    return {...result,output:result.passed ? slash(relative(root,target)) : null,
      bytes:Buffer.byteLength(html),sha256:hash(html),notices:noticeText ? notices : null}
  } finally { await rm(temp,{recursive:true,force:true}) }
}
