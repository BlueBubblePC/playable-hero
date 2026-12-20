import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile, cp, realpath } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { unzipSync } from 'fflate'
import { chromium, expect } from '@playwright/test'
import { createServer, preview } from 'vite'
import { inventory, serveStatic } from '../skills/playable-hero/scripts/lib/local.mjs'

const root=dirname(fileURLToPath(import.meta.url))
const repo=resolve(root,'..')
const exec=promisify(execFile)
const temp=await mkdtemp(join(tmpdir(),'skill install '))
const script=join(temp,'playable-hero/scripts/hero.mjs')
const archive=await readFile(join(repo,'public/downloads/playable-hero-skill.zip'))
const archiveHash=createHash('sha256').update(archive).digest('hex')
const fixture=join(root,'workspace')
const upstream=join(root,'upstream/swift-calc')
const evidence=join(repo,'artifacts')
const command=async (cwd,args)=> {
  const {stdout}=await exec(process.execPath,args,{cwd,maxBuffer:4_000_000})
  return stdout
}
const hero=async(project,...args)=>JSON.parse(await command(temp,[script,...args,'--project',project,'--json']))
const record=(name,data)=>writeFile(join(evidence,name+'.json'),JSON.stringify(data,null,2)+'\n')
const readJson=async path=>JSON.parse(await readFile(path,'utf8'))
async function exportWorkspace(dir,out) {
  const read=file=>readFile(join(repo,file),'utf8')
  const notices=await Promise.all(['node_modules/react/LICENSE','node_modules/react-dom/LICENSE',
    'node_modules/scheduler/LICENSE','node_modules/vite/LICENSE.md'].map(async file=>{
      const notice=await read(file)
      return file+'\n'+notice.split('# Licenses of bundled dependencies')[0]
    }))
  await writeFile(join(fixture,dir,'notices.txt'),notices.join('\n'))
  const result=await hero(fixture,'export','--dir',out,'--out',dir+'/editor.html','--notices',dir+'/notices.txt')
  assert.equal(result.passed,true)
  assert.equal(result.demo.outputs.theme.bytes,81)
  const html=await readFile(join(fixture,result.output))
  assert.equal(createHash('sha256').update(html).digest('hex'),result.sha256)
  const terms=await read('LICENSE')
  const document=html.toString('utf8').replaceAll('\r\n','\n')
  assert.equal(document.split(terms.replaceAll('\r\n','\n')).length,2,'Include the Skill license exactly once')
  assert.ok(document.includes('node_modules/react/LICENSE'),'Keep React notices in the same export')
  await writeFile(join(evidence,'theme-editor.html'),html)
  console.log('PASS standalone HTML editor replay via '+result.transport+' with notices and actual CSS download')
  return result
}
async function trial(project,name,action) {
  const folder=await mkdtemp(join(project,'.playable-eval-'))
  const dir=relative(project,folder)
  const out=dir+'/result'
  try {
    const info=await hero(project,'doctor')
    assert.ok(info.buildPackagesPresent && info.comparisonPackagesPresent)
    const {report,details}=await action(dir,out)
    assert.equal(report.status,'verified', JSON.stringify(report))
    const status=await hero(project,'status','--dir',out)
    assert.equal(status.fresh,true)
    const comparison=await readJson(join(folder,'result/comparison.json'))
    assert.deepEqual(comparison.demo.outputs,comparison.source.outputs)
    assert.ok(comparison.passed && comparison.outputsEqual)
    assert.deepEqual(comparison.demo.networkViolations,[])
    const output=join(evidence,name)
    // Each trial has its own fresh artifact tree. Copy the exact tested build.
    await rm(output,{recursive:true,force:true})
    await cp(join(folder,'result/dist'),output,{recursive:true})
    assert.deepEqual(await inventory(output),report.artifact)
    await record(name,{archiveHash,details,report,comparison})
    console.log('PASS',name,report.artifact.bytes,'bytes, matching behavior, source and build fingerprints current')
    // Detect stale evidence without touching the original project or saved build.
    await writeFile(join(folder,'result/dist/index.html'),'<!--changed-->',{flag:'a'})
    const stale=await exec(process.execPath,[script,'status','--project',project,'--dir',out],{cwd:temp}).then(()=>null,error=>error)
    assert.equal(stale?.code,1)
    assert.equal(JSON.parse(stale.stdout).artifactChanged,true)
  } catch (e) { console.error(e.stderr || e.stdout || e.message); throw e }
  finally { await rm(folder,{recursive:true,force:true}) }
}

async function calculator() {
  const check=()=>command(root,[join(root,'upstream/check-source.mjs')])
  console.log((await check()).trim())
  const vite=join(upstream,'node_modules/vite/bin/vite.js')
  await command(upstream,[vite,'build'])
  // Use the upstream's normal SPA preview semantics. Its HTML references a
  // missing icon. A strict static origin reports an unrelated 404 for it.
  const server=await preview({root:upstream,configFile:false,logLevel:'error',
    preview:{host:'127.0.0.1',port:0,strictPort:false,open:false}})
  try { await trial(upstream,'swift-calc',async(dir,out)=>{
    const discovery=await hero(upstream,'discover','--query','Temperature')
    const c=discovery.candidates[0]
    assert.equal(c.exportName,'ConversionCalculator')
    assert.ok(c.props.some(p=>p.name==='calculate'&&p.required&&p.callback))
    const entry=['--entry',c.entry,'--export',c.exportName]
    const bindings=dir+'/bindings.ts'
    const usage=c.usages.find(u=>u.props.includes('calculate'))
    const opts=['bind',...entry,'--usage',usage.file,'--line',String(usage.line),'--out',bindings]
    const preview=await hero(upstream,...opts)
    assert.deepEqual(preview.hooks,['useCalculator'])
    assert.deepEqual(preview.props,['calculate'])
    const generated=await hero(upstream,...opts,'--write')
    assert.equal(generated.code,preview.code)
    await copyFile(join(root,'upstream/scenario.mjs'),join(upstream,dir,'scenario.mjs'))
    const report=await hero(upstream,'run',...entry,'--styles',discovery.styles[0],
      '--bindings',bindings,'--scenario',dir+'/scenario.mjs','--source-url',server.resolvedUrls.local[0],'--out',out)
    const comparison=await readJson(join(upstream,out,'comparison.json'))
    assert.equal(comparison.demo.outputs.readings.length,7)
    return {report,details:{commit:'183b6aa51e624ee570b24e1622be842c52efae95',candidate:c,
      generatedBindings:preview.code,styles:discovery.styles,upstreamFilesChecked:33}}
  }) } finally { await server.close() }
  console.log((await check()).trim())
}

async function workspace() {
  const server=await createServer({root:fixture,configFile:join(fixture,'vite.config.ts'),logLevel:'error',
    server:{host:'127.0.0.1',port:0,strictPort:false,open:false}})
  try {
    await server.listen()
    const original=server.resolvedUrls.local[0]+'projects/public-project/editor'
    await trial(fixture,'workspace',async(dir,out)=>{
      const report=await hero(fixture,'run','--config','playable.json','--source-url',original,'--out',out)
      assert.equal(report.replacements.length,1)
      const host=await serveStatic(join(fixture,out,'dist'))
      let browser
      try {
        browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
        const page=await browser.newPage({viewport:{width:390,height:844}})
        await page.goto(host.url)
        const brand=page.getByLabel('Brand color',{exact:true})
        const button=name=>page.getByRole('button',{name,exact:true})
        await expect(brand).toHaveValue('#315cff')
        for (const pending of [false,true]) {
          await brand.fill('#22aa44')
          await button('Save').click()
          if (pending) await expect(button('Saving…')).toBeVisible()
          else await expect(page.getByTestId('result')).toHaveText('Saved')
          await button('Restart demo').click()
          await expect(brand).toHaveValue('#315cff')
        }
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        await page.goto(original)
        await expect(brand).toBeVisible()
        await page.evaluate(url=>{
          const iframe=document.createElement('iframe')
          iframe.title='Sample editor'
          iframe.src=url
          document.body.append(iframe)
        },host.url)
        await expect(page.frameLocator('iframe[title="Sample editor"]').getByLabel('Brand color',{exact:true})).toHaveValue('#315cff')
        assert.ok(await page.evaluate(async()=> (await fetch('/api/projects/public-project')).ok))
      } finally { await browser?.close(); await host.close() }
      return {report,details:{constructedHost:true,scenarioSteps:20,iframeParentApi:true,
        restartAfterSave:true,restartDuringSave:true,viewport:390,html:await exportWorkspace(dir,out)}}
    })
  } finally { await server.close() }
}

try {
  const files=unzipSync(archive)
  for (const [name,data] of Object.entries(files)) {
    assert.ok(name.startsWith('playable-hero/')&&!name.includes('..')&&!name.includes('\\'))
    const target=join(temp,name)
    await mkdir(dirname(target),{recursive:true})
    await writeFile(target,data,{flag:'wx'})
    assert.deepEqual(Buffer.from(data),await readFile(join(repo,'skills',name)))
  }
  assert.ok(!((await realpath(script)).startsWith(repo)))
  await mkdir(evidence,{recursive:true})
  const quick=process.argv.includes('--try-workspace')
  if (!quick) await calculator()
  await workspace()
  if (quick) {
    const demo=await serveStatic(join(evidence,'workspace'))
    console.log('Verified local theme editor  '+demo.url+'  (Ctrl+C to stop)')
    console.log('Change the brand color to #7c3aed, check 5.70:1, then export theme.css.')
    console.log('The demo uses a sample workspace and saves in memory. Results in artifacts/workspace.json.')
    const close=()=>demo.close()
    process.once('SIGINT',close)
    process.once('SIGTERM',close)
  } else console.log('PASS external ZIP installation, real application, coupled host and stale-build detection.')
} finally { await rm(temp,{recursive:true,force:true}) }
