import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { chromium, expect } from '@playwright/test'
import { scaffoldDemo } from '../skills/playable-hero/scripts/scaffold-demo.mjs'

const cli = fileURLToPath(new URL('../skills/playable-hero/scripts/scaffold-demo.mjs',import.meta.url))
const base = fileURLToPath(new URL('../',import.meta.url))
const require = createRequire(import.meta.url)
const vite = join(dirname(require.resolve('vite/package.json')),'bin/vite.js')
const run = (cwd,...args) => execFileSync(process.execPath,args,{cwd,encoding:'utf8',stdio:'pipe'})
const read = path => readFile(path,'utf8')
const basic = 'export default function Widget() {return <p>Ready</p>}'
const tsconfig = JSON.stringify({compilerOptions:{
  strict:true, skipLibCheck:true, noUnusedLocals:true, noUnusedParameters:true,baseUrl:'.',
  paths:{'@/*':['src/*']}, jsx:'react-jsx', module:'esnext',moduleResolution:'bundler'
},files:['src/unrelated.ts']})

async function host(t, files = {}) {
  const root = await mkdtemp(join(base, '.mount tests '))
  t.after(()=>rm(root,{recursive:true,force:true}))
  async function put(file, text) {
    await mkdir(dirname(join(root,file)),{recursive:true})
    await writeFile(join(root,file),text)
  }
  for (const [file,text] of Object.entries({
    'package.json':'{"type":"module"}', 'src/Widget.tsx':basic,
    'tsconfig.json':tsconfig, 'src/unrelated.ts':'const n: string = 123',...files
  })) await put(file,text)
  const outDir = 'demos/with spaces'
  return {
    root,put,
    generate:(opts={})=>scaffoldDemo({projectRoot:root,entry:'src/Widget.tsx',exportName:'default',outDir,...opts}),
    check:()=>run(root,join(outDir,'typecheck.mjs')),
    build:()=>run(root,vite,'build','--config',join(outDir,'vite.config.mjs')),
  }
}

test('symlinked CLI works and respects a preexisting output, metadata and external paths',async t=>{
  const {root,generate}=await host(t)
  const link = join(root,'installed CLI.mjs')
  await symlink(cli,link)
  assert.match(run(root,link,'--help'),/--bindings/)
  await symlink(base,join(root,'outside'))
  for (const outDir of ['.','src','../outside','.git/demo','node_modules/demo','outside/demo']) {
    await assert.rejects(generate({outDir}),/inside|exists|metadata|symlink/)
  }
  await generate()
  await assert.rejects(generate(),/already exists/)
  assert.equal(await read(join(root,'src/Widget.tsx')),basic)
})

test('context, explicit assets and hook dependencies all enter the effective graph',async t=>{
  const {generate,put,root}=await host(t,{
    'src/Widget.tsx':"import {useContext,createContext} from 'react';const C = createContext(1);export default function Widget(){return <div>{useContext(C)}</div>}",
    'provider.tsx':"export const DemoProvider = ({children}:{children:React.ReactNode})=>children",
    'bindings.ts':"import fs from 'node:fs';export function useDemoProps(){return {n:fs.existsSync('x')}}",
    'src/shared.css':"body{background:url('/hero.svg')}",'public/hero.svg':'<svg/>',
    'overrides.json':'{"modules":{"src/Widget.tsx":"provider.tsx"}}',
  })
  await assert.rejects(generate(),/--adapter/)
  await assert.rejects(generate({adapter:'provider.tsx',bindingsPath:'bindings.ts'}),/node:fs/)
  await assert.rejects(generate({adapter:'provider.tsx',styles:['src/shared.css']}),/root-relative/)
  await assert.rejects(generate({overridesPath:'overrides.json'}),/selected feature/)
  await put('src/shared.css',"body{background:url('@/hero.svg')}")
  await put('src/hero.svg','<svg/>')
  const {manifest,analysis}=await generate({adapter:'provider.tsx',styles:['src/shared.css']})
  assert.equal(manifest.delivery.embed,'iframe-or-separate-document')
  assert.equal(analysis.files.some(item=>item.path==='src/hero.svg'),true)
  assert.ok(!(await read(join(root,'demos/with spaces/analysis.json'))).includes(root))
})

test('portable build skips host config, supports callbacks, JSON props, asset aliases and strict typing',async t=>{
  const {check,build,generate,put}=await host(t,{
    'vite.config.mjs':"throw new Error('host config executed')",
    'src/Widget.tsx':"export function Widget({value,change,kind}:{value:string;change:(s:string)=>void;kind:'demo'|'live'}){return <button onClick={()=>change(kind)}>{value}</button>}",
    'bindings.ts':"import {useState} from 'react';export function useDemoProps(){const [value,change]=useState('A');return {value,change}}",
    'src/host.css':"body{background:url('@/icon.svg')}",'src/icon.svg':'<svg/>',
    'public.json':'{"kind":"demo"}',
  })
  await generate({portableConfig:true,exportName:'Widget',bindingsPath:'bindings.ts',propsPath:'public.json',styles:['src/host.css']})
  assert.match(check(),/effective imports/)
  assert.match(build(),/built in/)
  await put('bindings.ts',"export function useDemoProps(){return {value:123,change:()=>{}}}")
  assert.throws(check,/not assignable/)
})

test('explicit replacements drive both build and checker, with an incompatible adapter rejected',async t=>{
  const {check,build,generate,put}=await host(t,{
    'src/Widget.tsx':"import {a} from '@/server';import {b} from 'not-installed';export default function Widget(){const result:string=a()+b();return <div>{result}</div>}",
    'src/server.ts':"import fs from 'node:fs';export const a=()=>fs.existsSync('x')",
    'data.ts':"export const a=()=>1;export const b=()=>'b'",
    'map.json':'{"modules":{"src/server.ts":"data.ts","not-installed":"data.ts"}}',
  })
  await assert.rejects(generate(),/node:fs/)
  const {manifest}=await generate({overridesPath:'map.json'})
  assert.equal(manifest.replacements.length,2)
  assert.match(check(),/effective imports/)
  assert.match(build(),/built in/)
  await put('data.ts',"export const a=()=>1;export const b=()=>2")
  assert.throws(check,/not assignable/)
})

test('exact adapters win over host Vite aliases in emitted code without replacing subpaths',async t=>{
  const {check,build,generate}=await host(t,{
    'src/Widget.tsx':"import {label} from '@/labels';import {detail} from '@/labels/detail';export default function Widget(){const result:string=label;return <div>{result}{detail}</div>}",
    'src/labels.ts':"export const label='UNWANTED_ORIGINAL'",
    'src/labels/detail.ts':"export const detail='RETAINED_SUBPATH'",
    'local.ts':"export const label='ADAPTED_MARKER'",
    'map.json':'{"modules":{"@/labels":"local.ts"}}',
    'vite.config.mjs':"import {resolve} from 'node:path';export default {resolve:{alias:{'@':resolve('src')}}}",
  })
  const {outputDirectory}=await generate({overridesPath:'map.json'})
  assert.match(check(),/effective imports/)
  assert.match(build(),/built in/)
  const assets = join(outputDirectory,'dist/assets')
  const js = (await Promise.all((await readdir(assets)).filter(n=>n.endsWith('.js')).map(n=>read(join(assets,n))))).join('\n')
  assert.ok(js.includes('ADAPTED_MARKER'))
  assert.ok(!js.includes('UNWANTED_ORIGINAL'))
  assert.ok(js.includes('RETAINED_SUBPATH'))
})

test('original Vite transforms and raw-query types survive a strict build',async t=>{
  const {generate,check,build,root}=await host(t,{
    'src/Widget.tsx':"import text from './src.ts?raw';import css from './special.css';export default function Widget(){return <pre>{css.trim() + text}</pre>}",
    'src/src.ts':"export const neverImported = 'as module'",
    'src/special.css':'body{color:rebeccapurple}',
    'src/special.css.d.ts':'declare const css:string;export default css',
    'provider.tsx':"import type {ReactNode} from 'react';export const DemoProvider=({children}:{children:ReactNode})=><>{children}</>",
    'vite.config.mjs':"import {resolve} from 'node:path';export default {plugins:[{name:'inline',enforce:'pre',resolveId(id){if(id==='./special.css')return resolve('src/special.css')+'?inline'}}]}",
  })
  await generate({adapter:'provider.tsx'})
  assert.match(check(),/effective imports/)
  assert.match(build(),/built in/)
  const html=await read(join(root,'demos/with spaces/dist/index.html'))
  assert.match(html,/name="generator" content="playable-hero"/)
})

test('JSX features can use provider-backed bindings, retry failed reset and report offline calls',async t=>{
  const {generate,check,build}=await host(t,{
    'src/Legacy.jsx':`
      export default function Legacy({label,rename}) {
        return <section>
          <p data-testid="value">{label}</p>
          <button type="button" onClick={()=>rename('changed')}>Change</button>
          <button type="button" onClick={()=>fetch('/api/save?token=test').catch(()=>{})}>Save</button>
        </section>
      }
    `,
    'provider.tsx':`
      import {createContext,type ReactNode} from 'react'
      export const Label = createContext('outside')
      let count = 0
      export function DemoProvider({children}:{children:ReactNode}) {
        return <Label.Provider value="inside">{children}</Label.Provider>
      }
      export async function resetDemoState() {
        if (!count++) throw new Error('Reset failed')
      }
    `,
    'bindings.ts':`
      import {useState,useContext} from 'react'
      import {Label} from './provider'
      export function useDemoProps(){const [label,rename]=useState(useContext(Label));return {label,rename}}
    `,
  })
  const {outputDirectory}=await generate({entry:'src/Legacy.jsx',adapter:'provider.tsx',bindingsPath:'bindings.ts'})
  assert.match(check(),/effective imports/)
  assert.match(build(),/built in/)
  const server=await preview({configFile:join(outputDirectory,'vite.config.mjs'),logLevel:'error',preview:{host:'127.0.0.1',port:0,strictPort:false}})
  t.after(()=>new Promise(resolve=>server.httpServer.close(resolve)))
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
  try {
    const page=await browser.newPage()
    const requests=[]
    page.on('request',request=>requests.push(request.url()))
    await page.goto(server.resolvedUrls.local[0])
    await expect(page.getByRole('alert')).toHaveText('Reset failed')
    const restart=page.getByRole('button',{name:'Restart demo'})
    const value=page.getByTestId('value')
    await restart.click()
    await expect(value).toHaveText('inside')
    await page.getByRole('button',{name:'Change'}).click()
    await expect(value).toHaveText('changed')
    await restart.click()
    await expect(value).toHaveText('inside')
    const local=await page.evaluate(async () => {
      const url=URL.createObjectURL(new Blob(['hello']))
      try {return await (await fetch(url)).text()} finally {URL.revokeObjectURL(url)}
    })
    assert.equal(local,'hello')
    await page.getByRole('button',{name:'Save'}).click()
    await expect(page.getByRole('alert')).toContainText('local data adapter')
    assert.ok(!requests.some(url=>url.includes('/api/save')))
    const attempts=await page.evaluate(()=>window.__PLAYABLE_HERO_NETWORK__)
    assert.equal(attempts.length,1)
    assert.match(attempts[0].url,/\/api\/save$/)
  } finally {await browser.close()}
})
