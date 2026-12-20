import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectRun, runPipeline, validateOptions } from '../skills/playable-hero/scripts/lib/pipeline.mjs'
import { newTarget } from '../skills/playable-hero/scripts/lib/local.mjs'
import { exportHtml, inlineBuild } from '../skills/playable-hero/scripts/lib/html.mjs'
import ts from 'typescript'

const here=dirname(fileURLToPath(import.meta.url))
const script=join(here,'../skills/playable-hero/scripts/hero.mjs')
const cli=promisify(execFile)
const read=async path=>JSON.parse(await readFile(path,'utf8'))
const feature={entry:'Feature.tsx',export:'default',out:'review one'}
async function host(t) {
  const root=await mkdtemp(join(here,'.pipeline test '))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await writeFile(join(root,'package.json'),'{"name":"pipeline-fixture","type":"module"}')
  await writeFile(join(root,'tsconfig.json'),'{"compilerOptions":{"strict":true,"skipLibCheck":true}}')
  await writeFile(join(root,feature.entry), 'import { useState } from "react"\nexport default function Feature({start}:{start:number}) { const [n,setN]=useState(start); return <button onClick={()=>setN(n+1)}>{n}</button> }')
  await writeFile(join(root,'props.json'),'{"start":4}')
  return root
}

test('CLI rejects ambiguous flags, unsafe outputs and incomplete comparisons before a build', async t=>{
  const root=await host(t)
  for (const options of [{scenario:'s.json'},{sourceUrl:'http://localhost/'},
    {scenario:'s.json',sourceUrl:'http://localhost',sourceDist:'dist'},
    {scenario:'s.json',sourceDist:'dist',sourcePath:'//example.org'}, {scenaro:'typo'}]) {
    assert.throws(()=>validateOptions({...feature,...options}))
  }
  await symlink(here,join(root,'target'),'dir')
  for (const path of ['../other','Feature.tsx','target/other','node_modules/out']) {
    await assert.rejects(newTarget(root,path))
  }
  for (const args of [['run','--entry','a','--entry','b'],['run','--misspelled'],['status','--dir']]) {
    await assert.rejects(cli(process.execPath,[script,...args],{cwd:root}),{code:2})
  }
})

test('a build without a comparison stays unverified, failures keep a diagnostic',async t=>{
  const root=await host(t)
  const report=await runPipeline(root,{...feature,props:'props.json'})
  assert.equal(report.status,'built-unverified',report.error)
  const manifest=await read(join(root,feature.out,'demo-manifest.json'))
  await assert.rejects(exportHtml(root,{dir:feature.out,out:'demo.html'}),/verified run/)
  assert.equal(manifest.verification.status,report.status)
  assert.equal((await inspectRun(root,feature.out)).fresh,true)
  await assert.rejects(runPipeline(root,feature),/existing output/)
  await writeFile(join(root,'props.json'),'{"start":"unusable"}')
  const state=await inspectRun(root,feature.out)
  assert.deepEqual(state.changed,['props.json'])
  assert.equal(state.status,'stale')
  const failed=await runPipeline(root,{...feature,props:'props.json',out:'type failure'})
  assert.equal(failed.stage,'typecheck')
  assert.equal(failed.status,'failed')
  assert.match((await read(join(root,'type failure/run.json'))).error,/number/)
})

test('status detects missing or altered evidence, source build, harness and demo',async t=>{
  const root=await host(t)
  await mkdir(join(root,'site'))
  const html='<button onclick="this.textContent=5">4</button>'
  await writeFile(join(root,'site/index.html'),html)
  await writeFile(join(root,'flow.json'),JSON.stringify({steps:[
    {action:'click',role:'button',name:'4'},
    {action:'observe',role:'button',name:'5',read:'text',expect:'5',as:'value'}
  ]}))
  const plan={...feature,props:'props.json',sourceDist:'site',scenario:'flow.json'}
  await writeFile(join(root,'plan.json'),JSON.stringify(plan))
  const {stdout}=await cli(process.execPath,[script,'run','--config','plan.json','--json'],{
    cwd:root,env:{...process.env,NODE_ENV:'development'}
  })
  assert.equal(JSON.parse(stdout).status,'verified')
  const output=join(root,feature.out)
  const bundle=JSON.parse(stdout).artifact.files.find(file=>file.path.endsWith('.js'))
  assert.ok(!(await readFile(join(output,'dist',bundle.path),'utf8')).includes('Download the React DevTools'),
    'A development server must not cause the extracted demo to ship a development build of React')
  const status=()=>inspectRun(root,feature.out)
  assert.equal((await status()).fresh,true)
  await rm(join(output,'comparison.json'))
  assert.equal((await status()).comparisonChanged,true)
  await assert.rejects(exportHtml(root,{dir:feature.out,out:'demo.html'}),/stale/)
  await writeFile(join(output,'comparison.json'),'{"passed":true}')
  assert.equal((await status()).comparisonChanged,true)
  await writeFile(join(root,'site/index.html'),html+'changed')
  assert.equal((await status()).sourceChanged,true)
  await writeFile(join(output,'main.tsx'),'changed')
  await writeFile(join(root,'plan.json'),'{}')
  await rm(join(output,'dist'),{recursive:true})
  const result=await status()
  assert.equal(result.status,'stale')
  assert.equal(result.recordedStatus,'verified')
  assert.ok(result.changed.includes(feature.out+'/main.tsx') && result.changed.includes('plan.json'))
  assert.equal(result.artifactChanged,true)
})

test('generated pages carry the Skill license separately from the host license, even without --notices',async t=>{
  const root=await host(t)
  const original='Copyright the host project. Separate terms apply.\n'
  await writeFile(join(root,'LICENSE'),original)
  const report=await runPipeline(root,{...feature,props:'props.json'})
  assert.equal(report.status,'built-unverified',report.error)
  const license=await readFile(join(here,'../skills/playable-hero/LICENSE'),'utf8')
  const folder=join(root,feature.out)
  assert.equal(await readFile(join(root,'LICENSE'),'utf8'),original)
  assert.equal(await readFile(join(folder,'LICENSE.playable-hero'),'utf8'),license)
  const files=new Map(await Promise.all(report.artifact.files.map(async ({path})=>
    [path,await readFile(join(folder,'dist',path),'utf8')])))
  for (const html of [files.get('index.html'),inlineBuild(ts,files),inlineBuild(ts,files,original)]) {
    const notice=html.match(/<template id="playable-hero-license">([\s\S]*?)<\/template>/)?.[1]
    assert.equal(notice?.replaceAll('\r\n','\n'),license.replaceAll('\r\n','\n'))
  }
  assert.ok(inlineBuild(ts,files,original).includes(original))
})

test('single-file export keeps notices inert and refuses unbundled code, assets and styles',()=>{
  const html='<meta name="generator" content="playable-hero"><script type="module" crossorigin src="./assets/main.js"></script><link rel="stylesheet" href="./assets/theme.css"><body></body>'
  const bundle=(js='console.log("</body>")',css='button{color:red}')=>new Map([
    ['index.html',html],['assets/main.js',js],['assets/theme.css',css]
  ])
  const page=inlineBuild(ts,bundle(),'License & </template><script>broken()</script>')
  assert.ok(page.includes('<style>button{color:red}</style>'))
  assert.ok(page.includes('License &amp; &lt;/template&gt;&lt;script&gt;'))
  assert.ok(page.includes('console.log("</body>")'))
  for (const files of [bundle('import("chunk.js")'),bundle('console.log(import.meta.url)'),
    bundle('console.log("</script>")'),bundle('',"a{background:url('./a.png')}"),
    bundle().set('assets/chunk.js','')]) assert.throws(()=>inlineBuild(ts,files),/dist/)
})
