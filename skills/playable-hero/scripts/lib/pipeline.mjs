import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path'
import { analyzeFeature } from '../analyze-feature.mjs'
import { scaffoldDemo } from '../scaffold-demo.mjs'
import { verifyDemo } from '../verify-demo.mjs'
import { dependencies, projectFile, hash, inventory, newTarget, serveStatic, slash } from './local.mjs'

const json = data => JSON.stringify(data,null,2)+'\n'
const save = (file,value) => writeFile(file,json(value),{flag:'wx',mode:0o600})
const fields = ['entry','export','out','adapter','bindings','props','overrides','styles','scenario',
  'sourceUrl','sourceDist','sourcePath','portableConfig','timeoutMs']
export function validateOptions(plan) {
  if (!plan || Array.isArray(plan) || typeof plan!=='object') throw new Error('Use a JSON object for the run configuration.')
  for (const [key,value] of Object.entries(plan)) {
    if (!fields.includes(key)) throw new Error('Unknown configuration key '+key)
    if (key==='styles') {
      if (!Array.isArray(value) || value.some(item=>typeof item!=='string'||!item.trim())) throw new Error('styles must be an array of paths.')
    } else if (key==='portableConfig') {
      if (typeof value!=='boolean') throw new Error('portableConfig must be a boolean.')
    } else if (key==='timeoutMs') {
      if (!Number.isInteger(value) || value<100 || value>120000) throw new Error('timeoutMs must be an integer from 100 to 120000.')
    } else if (typeof value!=='string'||!value.trim()) throw new Error('Expected a nonempty string for '+key)
  }
  if (!plan.entry || !plan.export) throw new Error('Choose entry and export from hero.mjs discover first.')
  const sources = [plan.sourceUrl,plan.sourceDist].filter(Boolean)
  if (sources.length>1 || Boolean(sources.length)!==Boolean(plan.scenario)) {
    throw new Error('For comparison supply one sourceUrl or sourceDist together with scenario. Omit both for build-only mode.')
  }
  if (plan.sourceUrl) {
    const url = new URL(plan.sourceUrl)
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) source URL without embedded credentials.')
  }
  if (plan.sourcePath && (!plan.sourceDist || !/^\/(?![\/\\])/.test(plan.sourcePath))) throw new Error('sourcePath needs sourceDist and a root-relative path.')
}

function execute(cwd,args,stage) {
  return new Promise((ok,fail)=>{
    // Vite dev servers can set NODE_ENV on their parent process. Only the
    // isolated build should get production mode. Leave the original app alone.
    const env=stage==='build' ? {...process.env,NODE_ENV:'production'} : process.env
    const child=spawn(process.execPath,args,{cwd,env,stdio:['ignore','pipe','pipe'],windowsHide:true})
    let details=''
    for (const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{
      details=(details+chunk.toString()).slice(-5000)
    })
    child.once('error',fail)
    child.once('close',code=>{
      if (code===0) ok()
      else fail(new Error(stage+' failed ('+code+').\n'+details.trim()))
    })
  })
}

async function snapshot(root, paths) {
  const hashes={}
  for (const name of new Set(paths.filter(Boolean))) {
    const file = await projectFile(root,name)
    hashes[slash(relative(root,file))]=hash(await readFile(file))
  }
  return hashes
}

function changes(before, after) {
  return [...new Set([...Object.keys(before),...Object.keys(after)])].filter(name=>before[name]!==after[name])
}

async function sourceFiles(root, plan, generated) {
  const config = ['package.json','package-lock.json','yarn.lock','pnpm-lock.yaml','bun.lock',
    'tsconfig.json','tsconfig.app.json','postcss.config.js','postcss.config.cjs','tailwind.config.js']
  const paths=[...generated.analysis.files.map(f=>f.path),plan.scenario,plan.props,plan.overrides,generated.manifest.hostConfig]
  for (const name of config) {
    try { await projectFile(root,name); paths.push(name) }
    catch (error) { if (error.code!=='ENOENT') throw error }
  }
  return paths
}

export async function inspectRun(projectRoot, name) {
  const root=await realpath(resolve(projectRoot))
  const reportFile=await projectFile(root,join(name,'run.json'))
  const report=JSON.parse(await readFile(reportFile,'utf8'))
  if (report.kind!=='playable-hero/run' || !report.inputs || !report.artifact) throw new Error('Expected a completed build in '+name)
  const changed=[]
  for (const [input,digest] of Object.entries(report.inputs)) {
    try {
      if (hash(await readFile(await projectFile(root,input)))!==digest) changed.push(input)
    } catch {changed.push(input)}
  }
  const dir=dirname(reportFile)
  const artifactChanged=await inventory(join(dir,'dist')).then(now=>now.sha256!==report.artifact.sha256,()=>true)
  let sourceChanged=false, comparisonChanged=false
  if (report.sourceBuild) {
    try {
      const file=await projectFile(root,join(report.sourceBuild.directory,'index.html'))
      sourceChanged=(await inventory(dirname(file))).sha256!==report.sourceBuild.sha256
    } catch { sourceChanged=true }
  }
  if (report.comparison || report.status==='verified') {
    try {
      const file=await projectFile(root,join(name,'comparison.json'))
      comparisonChanged=hash(await readFile(file))!==report.comparison?.sha256
    } catch { comparisonChanged=true }
  }
  const fresh=!changed.length&&!artifactChanged&&!sourceChanged&&!comparisonChanged
  return {status:fresh ? report.status : 'stale',recordedStatus:report.status,
    fresh,changed,artifactChanged,sourceChanged,comparisonChanged,
    scope:'Checks recorded local files only. Re-run for a live source URL, backend, environment or plugin changes.'}
}

function summarizeFailure(report) {
  const diff=report.firstDifference
  const messages=[]
  if (diff) messages.push('Different observation '+diff.path+' (source '+JSON.stringify(diff.source)+', demo '+JSON.stringify(diff.demo)+')')
  for (const mode of ['source','demo']) {
    const side=report[mode]
    for (const event of side.networkViolations) messages.push(mode+' attempted '+event.kind+' '+event.url)
    for (const item of [...side.errors,...side.pageErrors,...side.consoleErrors]) messages.push(mode+' '+item)
  }
  return messages.slice(0,6).join('\n') || 'Workflow failed. Inspect comparison.json.'
}

export async function runPipeline(projectRoot, plan, configPath) {
  validateOptions(plan)
  const root=await realpath(resolve(projectRoot))
  const deps=dependencies(root,{verify:!!plan.scenario,portable:plan.portableConfig})
  if (deps.missing.length) throw new Error('Missing target packages '+deps.missing.join(', ')+'. Run hero.mjs doctor for details.')
  const outDir=plan.out ?? 'playable-runs/run-'+new Date().toISOString().replace(/[:.]/g,'-')
  const output=await newTarget(root,outDir)
  const out=slash(relative(root,output))
  if (plan.scenario) await projectFile(root,plan.scenario)
  let originalBuild
  if (plan.sourceDist) {
    if (isAbsolute(plan.sourceDist)) throw new Error('Use a project-relative sourceDist.')
    originalBuild=dirname(await projectFile(root,join(plan.sourceDist,'index.html')))
    if (output.startsWith(originalBuild+sep)) throw new Error('Choose a new output outside sourceDist.')
  }
  const original=await analyzeFeature({projectRoot:root,entry:plan.entry})
  const generated=await scaffoldDemo({projectRoot:root,entry:plan.entry,exportName:plan.export,
    adapter:plan.adapter,bindingsPath:plan.bindings,propsPath:plan.props,overridesPath:plan.overrides,
    styles:plan.styles,portableConfig:plan.portableConfig,outDir})
  const report={kind:'playable-hero/run',schemaVersion:1,entry:plan.entry,export:plan.export,output:out,
    status:'failed',stage:'inputs',dependencies:deps.resolved,replacements:generated.manifest.replacements,
    review:generated.analysis.findings.filter(f=>f.severity==='review').map(f=>({file:f.file,line:f.line,kind:f.kind})),
    generated:generated.manifest.delivery}
  const dist=join(output,'dist')
  let sourceServer, demoServer
  try {
    await save(join(output,'original.json'),{...original,projectRoot:'.'})
    const paths=await sourceFiles(root,plan,generated)
    paths.push(configPath)
    for (const file of ['LICENSE.playable-hero','main.tsx','index.html','network-guard.ts','typecheck.mjs','tsconfig.json','vite.config.mjs']) {
      paths.push(join(out,file))
    }
    for (const file of original.files) paths.push(file.path)
    report.inputs=await snapshot(root,paths)
    if (originalBuild) report.sourceBuild={directory:slash(relative(root,originalBuild)),sha256:(await inventory(originalBuild)).sha256}
    report.stage='typecheck'
    await execute(root,[join(output,'typecheck.mjs')],report.stage)
    report.stage='build'
    const require=createRequire(join(root,'package.json'))
    const vite=join(dirname(require.resolve('vite/package.json')),'bin/vite.js')
    await execute(root,[vite,'build','--config',join(output,'vite.config.mjs')],report.stage)
    report.artifact=await inventory(dist)
    const page=await readFile(join(dist,'index.html'),'utf8')
    const license=await readFile(join(output,'LICENSE.playable-hero'),'utf8')
    if (!page.replaceAll('\r\n','\n').includes(license.replaceAll('\r\n','\n'))) {
      throw new Error('Build removed or changed the Playable Hero license. Check host HTML transforms or use --portable-config.')
    }
    if (plan.scenario) {
      report.stage='comparison'
      if (originalBuild) sourceServer=await serveStatic(originalBuild,'/')
      demoServer=await serveStatic(dist)
      const sourceUrl=plan.sourceUrl || new URL(plan.sourcePath || '/',sourceServer.url).href
      const comparison=await verifyDemo({projectRoot:root,sourceUrl,demoUrl:demoServer.url,
        scenarioPath:plan.scenario,outputPath:out+'/comparison.json',timeoutMs:plan.timeoutMs})
      report.comparison={file:'comparison.json',scenario:comparison.scenario,passed:comparison.passed,
        sha256:hash(await readFile(join(output,'comparison.json'))),
        firstDifference:comparison.firstDifference}
      if (!comparison.passed) throw new Error(summarizeFailure(comparison))
    }
    report.stage='freshness'
    const changed=changes(report.inputs,await snapshot(root,paths))
    if (changed.length) throw new Error('Inputs changed during the run. Repeat after saving '+changed.join(', '))
    if (report.artifact.sha256!==(await inventory(dist)).sha256) throw new Error('Static files changed during comparison.')
    if (originalBuild && report.sourceBuild.sha256!==(await inventory(originalBuild)).sha256) throw new Error('Original static build changed during comparison.')
    report.status=plan.scenario ? 'verified' : 'built-unverified'
    report.stage='done'
  } catch (error) {
    report.error=error.message
  } finally {
    await Promise.all([sourceServer?.close(),demoServer?.close()])
    generated.manifest.verification={status:report.status,stage:report.stage,report:'run.json',
      ...(report.comparison && {comparison:report.comparison.file})}
    await writeFile(join(output,'demo-manifest.json'),json(generated.manifest))
    await save(join(output,'run.json'),report)
  }
  return report
}
