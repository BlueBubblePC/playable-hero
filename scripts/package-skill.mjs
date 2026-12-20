import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, unzipSync } from 'fflate'
import assert from 'node:assert/strict'

const project=fileURLToPath(new URL('../',import.meta.url))
const root=join(project,'skills')
const entries={}
async function collect(dir) {
  const items=await readdir(join(root,dir),{withFileTypes:true})
  for (const item of items.sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    const name=dir+'/'+item.name
    if (item.name.startsWith('.') || item.name==='node_modules') continue
    if (item.isDirectory()) await collect(name)
    else {
      assert.ok(item.isFile() && /(?:LICENSE|\.(?:md|mjs|tsx|css|json|ts))$/.test(item.name),'Unexpected Skill file '+name)
      entries[name]=[new Uint8Array(await readFile(join(root,name))),{mtime:new Date(2026,0,1)}]
    }
  }
}
await collect('playable-hero')
const output=join(project,'public/downloads')
await mkdir(output,{recursive:true})
const archive=zipSync(entries,{level:9})
const files=unzipSync(archive)
assert.ok(files['playable-hero/SKILL.md'])
assert.deepEqual(Buffer.from(files['playable-hero/LICENSE']),await readFile(join(project,'LICENSE')),
  'The Skill ZIP must include the full project license')
for(const [path, [source]] of Object.entries(entries)) assert.deepEqual(source,files[path])
await writeFile(join(output,'playable-hero-skill.zip'),archive)
console.log('Packaged',Object.keys(entries).length,'Skill files in public/downloads/playable-hero-skill.zip')
