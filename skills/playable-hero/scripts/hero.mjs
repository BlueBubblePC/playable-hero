#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { createRequire } from 'node:module'
import { realpath,readFile,writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectFile, newTarget, dependencies, serveStatic } from './lib/local.mjs'
import { runPipeline, inspectRun } from './lib/pipeline.mjs'
import { analyzeFeature } from './analyze-feature.mjs'

const help = `Playable Hero • extract one working React feature

Usage: node hero.mjs <command> [--project DIR] [--json]
  doctor      Check project packages, Node and Chromium
  discover    [--query "UI word, file or export"] [--scope src] [--limit 12]
  inspect     --entry FILE [--overrides FILE]
  bind        --entry FILE --export NAME --usage HOST.tsx [--line N]
              --out demo-adapters/bindings.ts [--write]
  run         --entry FILE --export NAME [--out NEW_DIR]
              [--adapter FILE] [--bindings FILE] [--props FILE] [--styles CSS ...]
              [--overrides FILE] [--portable-config] [--timeout-ms 30000]
              [--scenario FILE (--source-url URL | --source-dist DIR [--source-path /path])]
              [--config PLAN.json]
  status      --dir EXISTING_RUN
  serve       --dir EXISTING_RUN   Preview the current build on loopback
  export      --dir VERIFIED_RUN --out NEW_FILE.html [--notices FILE] [--timeout-ms 30000]

All file inputs relative to the project. Use --export default for a default export.
Bind previews the code until --write. No scenario means a build only.
Run writes a new directory, checks types, builds and, if supplied, runs the workflow.
Run accepts the same options in camelCase via JSON. CLI flags take precedence.
Exit 0 on command success, 1 on failed checks or stale evidence, 2 on setup errors.`

const commandOptions={
  doctor:['portable-config'], discover:['scope','query','limit'],
  inspect:['entry','overrides'], bind:['entry','export','usage','line','out','write'],
  run:['entry','export','out','config','adapter','bindings','props','styles','overrides','scenario',
    'source-url','source-dist','source-path','timeout-ms','portable-config'],
  status:['dir'],serve:['dir'],export:['dir','out','notices','timeout-ms']
}
const print=data=>console.log(JSON.stringify(data,null,2))
function number(input,key,max) {
  const n=Number(input)
  if (!Number.isInteger(n)||n<1||n>max) throw new Error(key+' must be a positive integer up to '+max)
  return n
}

function doctor(root, portable) {
  const hostConfig=['ts','mts','mjs','js','cts','cjs'].some(ext=>existsSync(join(root,'vite.config.'+ext)))
  const packages=dependencies(root,{verify:true,portable:portable||!hostConfig})
  const [major,minor]=process.versions.node.split('.').map(Number)
  const nodeSupported=major>22 || (major===22 && minor>=12)
  const playwright=packages.resolved['@playwright/test|playwright']?.name
  const require=createRequire(join(root,'package.json'))
  const browser=playwright && require(playwright).chromium
  const browserFound=Boolean(browser && existsSync(process.env.CHROMIUM_PATH || browser.executablePath()))
  const missing=packages.missing.filter(dep=>!dep.includes('|'))
  const versions=playwright && packages.resolved['@playwright/test|playwright'].version?.split('.').map(Number)
  const modern=Boolean(versions && (versions[0]>1 || (versions[0]===1 && versions[1]>=48)))
  const advice=[]
  if (!nodeSupported) advice.push('Use Node 22.12 or newer.')
  if (missing.length) advice.push('Install in the target project using its package manager: '+missing.join(', ')+'.')
  if (!modern) advice.push('Comparison requires playwright or @playwright/test 1.48 or newer.')
  if (browser && !browserFound) advice.push('Install Playwright Chromium or set CHROMIUM_PATH to a local executable. A headless-only browser install may still work.')
  return {node:process.versions.node,hostConfig,packages,analysisReady:nodeSupported && !!packages.resolved.typescript,
    buildPackagesPresent:nodeSupported && !missing.length,comparisonPackagesPresent:modern,browserFound,advice}
}

export async function main(args) {
  const [cmd,...rest]=args
  if (!cmd || args.includes('--help') || args.includes('-h')) { console.log(help); return 0 }
  if (!Object.hasOwn(commandOptions,cmd)) throw new Error('Unknown command '+cmd+'. See hero.mjs --help.')
  const options=Object.create(null)
  for (const opt of ['project','json',...commandOptions[cmd]]) {
    options[opt]={type:['portable-config','json','write'].includes(opt)?'boolean':'string',multiple:opt==='styles'}
  }
  const {values:v,tokens}=parseArgs({args:rest,options,tokens:true})
  const used=new Set()
  for (const token of tokens) {
    if (token.type!=='option') continue
    if (used.has(token.name)&&token.name!=='styles') throw new Error('Repeated option --'+token.name)
    used.add(token.name)
  }
  const root=await realpath(resolve(v.project || '.'))
  await projectFile(root,'package.json')
  if (cmd==='doctor') {
    const info=doctor(root,v['portable-config'])
    print(info)
    return info.buildPackagesPresent ? 0 : 1
  }
  if (cmd==='discover') {
    const {discover}=await import('./lib/discover.mjs')
    const report=await discover({projectRoot:root,query:v.query,limit:v.limit?number(v.limit,'limit',50):undefined,scope:v.scope})
    if (v.json) print(report)
    else {
      for (const item of report.candidates) {
        console.log(item.entry+':'+item.line+'  --export '+item.exportName)
        for (const prop of item.props) console.log('  '+prop.name+(prop.required?'':'?')+'  '+prop.type)
        for (const ref of item.usages.slice(0,3)) console.log('  used at '+ref.file+':'+ref.line+'  '+ref.props.join(', '))
      }
      if (report.styles.length) console.log('Host style candidates  '+report.styles.join(', '))
      if (!report.candidates.length) console.log('No matching exports. Try a UI label or remove --query.')
      for (const note of report.limitations) console.log(note)
    }
    return report.candidates.length ? 0:1
  }
  if (cmd==='inspect') {
    const result=await analyzeFeature({projectRoot:root,entry:v.entry,overridesPath:v.overrides})
    if (v.json) print({...result,projectRoot:'.'})
    else {
      console.log(result.entry+'  '+result.files.length+' local files, '+result.packages.length+' packages')
      for (const f of result.findings) {
        if (f.severity==='info') continue
        console.log('['+f.severity+'] '+f.file+':'+f.line+' '+f.message)
        if (f.boundary) console.log('  Inspect '+f.boundary.module+' → '+f.boundary.symbols.join(', '))
      }
      console.log('Static scan only. Run the selected workflow to check behavior.')
    }
    return result.findings.some(f=>f.severity==='blocker')?1:0
  }
  if (cmd==='bind') {
    for (const flag of ['entry','export','usage','out']) if (!v[flag]) throw new Error('Missing --'+flag)
    await newTarget(root,v.out)
    const {inferBindings}=await import('./lib/bindings.mjs')
    const result=inferBindings({projectRoot:root,entry:v.entry,exportName:v.export,usage:v.usage,
      usageLine:v.line,outputPath:v.out})
    if (result.code && v.write) await writeFile(await newTarget(root,v.out,true),result.code,{flag:'wx'})
    if (v.json) print({...result,written:!!(result.code && v.write)})
    else console.log(result.code ? (v.write?'Created '+v.out+'\n':'Preview. Add --write to create '+v.out+'\n')+result.code : result.reasons.join('\n'))
    return result.code?0:1
  }
  if (cmd==='export') {
    const { exportHtml }=await import('./lib/html.mjs')
    const result=await exportHtml(root,{...v,timeoutMs:v['timeout-ms']?number(v['timeout-ms'],'timeout-ms',120000):undefined})
    if (v.json || !result.passed) print(result)
    else {
      console.log('Exported '+result.output+' ('+result.bytes+' bytes, replay via '+result.transport+')')
      for (const note of result.limitations ?? []) console.log(note)
      if (!result.notices) console.log('Review applicable licenses before sharing. Use --notices to include a text file.')
    }
    return result.passed?0:1
  }
  if (cmd==='status' || cmd==='serve') {
    if (!v.dir) throw new Error('Specify --dir with a run directory.')
    const result=await inspectRun(root,v.dir)
    if (cmd==='serve' && result.fresh && ['verified','built-unverified'].includes(result.status)) {
      const server=await serveStatic(join(root,v.dir,'dist'))
      if (v.json) print({status:result.status,url:server.url})
      else console.log(result.status+'  '+server.url+'  (Ctrl+C to stop)')
      const close=()=>server.close()
      process.once('SIGINT',close)
      process.once('SIGTERM',close)
      return 0
    }
    print(result)
    return result.fresh && result.status!=='failed'?0:1
  }
  const plan=v.config ? JSON.parse(await readFile(await projectFile(root,v.config),'utf8')) : {}
  if (!plan || Array.isArray(plan) || typeof plan!=='object') throw new Error('Run config must be a JSON object.')
  for (const key of commandOptions.run) if (key!=='config' && v[key]!==undefined) {
    const camel=key.replace(/-([a-z])/g,(_,ch)=>ch.toUpperCase())
    plan[camel]=key==='timeout-ms'?number(v[key],key,120000):v[key]
  }
  const report=await runPipeline(root,plan,v.config)
  if (v.json) print(report)
  else {
    console.log(report.status+'  '+report.output+'/run.json')
    if (report.artifact) console.log('Built '+report.artifact.bytes+' bytes in '+report.output+'/dist/')
    if (report.comparison) console.log('Workflow evidence  '+report.output+'/comparison.json')
    if (report.error) console.error(report.stage+' failed\n'+report.error)
    if (report.status==='built-unverified') console.log('No comparison was run. Supply --scenario with --source-url or --source-dist to compare behavior.')
  }
  return report.status==='failed'?1:0
}
if (process.argv[1] && await realpath(process.argv[1]).catch(()=>null)===fileURLToPath(import.meta.url)) {
  try {process.exitCode=await main(process.argv.slice(2))}
  catch (error) {console.error(error.message); process.exitCode=2}
}
