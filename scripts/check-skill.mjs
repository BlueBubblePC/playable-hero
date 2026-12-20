import {readFile,stat,readdir,symlink,rm,mkdtemp} from 'node:fs/promises'
import {resolve,dirname,relative,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'

const repo=fileURLToPath(new URL('../',import.meta.url))
const dir=join(repo,'skills/playable-hero')
const source=path=>readFile(path,'utf8')
const skill=await source(join(dir,'SKILL.md'))
assert.match(skill,/^---\nname: playable-hero\ndescription: [^\n]{40,1024}\nlicense: LicenseRef-MITNC-1\.0\n---\n/)
const license=(await source(join(repo,'LICENSE'))).replaceAll('\r\n','\n')
assert.equal((await source(join(dir,'LICENSE'))).replaceAll('\r\n','\n'),license)
// Pin the published template, allowing only the project copyright substitution.
// https://github.com/the-shop/mitnc/blob/c60939f0d38bcd3368c16680de33d2cf96adb87a/LICENSE
const owner='Copyright (c) 2026 Playable Hero contributors'
assert.ok(license.includes(owner))
const original=license.replace(owner,'Copyright (c) 2026 The Shop')
assert.equal(createHash('sha256').update(original).digest('hex'),
  '2090f6c6012b88de074e5c60de0a0fcd54bccae4b6250be747ebe0e90c9dfb71',
  'Unexpected change to the MITNC-1.0 terms')
const pkg=JSON.parse(await source(join(repo,'package.json')))
const lock=JSON.parse(await source(join(repo,'package-lock.json')))
assert.equal(pkg.license,'SEE LICENSE IN LICENSE')
assert.equal(lock.packages[''].license,pkg.license)
assert.equal(lock.packages[''].version,pkg.version)
assert.equal(lock.version,pkg.version)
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
