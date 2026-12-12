import {readFile,stat,readdir,symlink,rm,mkdtemp} from 'node:fs/promises'
import {resolve,dirname,relative,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'

const repo=fileURLToPath(new URL('../',import.meta.url))
const dir=join(repo,'skills/playable-hero')
const source=path=>readFile(path,'utf8')
const skill=await source(join(dir,'SKILL.md'))
assert.match(skill,/^---\nname: playable-hero\ndescription: [^\n]{40,1024}\n---\n/)
assert.equal(await source(join(dir,'LICENSE')),await source(join(repo,'LICENSE')))
let links=0, scripts=0
for (const name of await readdir(dir,{recursive:true})) {
  const path=join(dir,name)
  if (name.endsWith('.md')) {
    const text=await source(path)
    for (const hit of text.matchAll(/\]\(([^)#\s]+)/g)) {
      const ref=hit[1]
      if (/^https?:/.test(ref)) continue
      const target=resolve(dirname(path),ref)
      assert.ok(!relative(dir,target).startsWith('..')&&(await stat(target)).isFile(),name+' broken link '+ref)
      links++
    }
  }
  if (name.endsWith('.mjs')) {
    execFileSync(process.execPath,['--check',path])
    const code=await source(path)
    for (const hit of code.matchAll(/^import .+? from ['"](\..+?)['"]/gm)) {
      if (hit[1].startsWith('node:')) continue
      const target=resolve(dirname(path),hit[1])
      assert.ok(!relative(dir,target).startsWith('..')&&(await stat(target)).isFile(),name+' standalone CLI import '+hit[1])
    }
    scripts++
  }
}
const tmp=await mkdtemp(join(tmpdir(),'installed skill '))
try {
  const hero=join(tmp,'hero.mjs')
  await symlink(join(dir,'scripts/hero.mjs'),hero)
  const help=execFileSync(process.execPath,[hero,'--help'],{cwd:tmp,encoding:'utf8'})
  for (const cmd of ['doctor','discover','inspect','bind','run','status','serve','export']) assert.ok(help.includes(cmd))
} finally {await rm(tmp,{recursive:true,force:true})}
console.log('Checked Skill metadata, license, CLI symlink, '+scripts+' modules and '+links+' internal links.')
