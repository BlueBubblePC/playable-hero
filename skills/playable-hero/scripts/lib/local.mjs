import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, lstat, realpath, readdir, mkdir } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep, dirname } from 'node:path'
import { createRequire } from 'node:module'

const within = (root, path) => {
  const name = relative(root,path)
  return name && !isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep)
}
export const slash = path => path.split(sep).join('/')
export const hash = data => createHash('sha256').update(data).digest('hex')
export async function projectFile(root, name) {
  if (!name || typeof name !== 'string' || isAbsolute(name) || !within(root,resolve(root,name))) {
    throw new Error('Use a project-relative file path. Received ' + JSON.stringify(name))
  }
  const path = await realpath(resolve(root,name))
  if (!within(root,path) || !(await lstat(path)).isFile()) throw new Error('File outside project or invalid file ' + name)
  return path
}

export async function newTarget(root, name, makeParents = false) {
  if (!name || typeof name !== 'string' || isAbsolute(name) || !within(root,resolve(root,name))) {
    throw new Error('Choose a new project-relative output.')
  }
  const path = resolve(root,name)
  const parts = relative(root,path).split(sep)
  if (parts.some(part => /^(?:\.git|node_modules|\.agents|\.claude|\.github)$/i.test(part))) {
    throw new Error('Choose an output under the project, outside dependencies, metadata and installed Skills.')
  }
  let current = root
  for (const part of parts) {
    current = join(current,part)
    const info = await lstat(current).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (info && (current === path || !info.isDirectory())) throw new Error('Refusing existing output or redirected path ' + name)
  }
  if (makeParents) await mkdir(dirname(path),{recursive:true})
  return path
}

export function dependencies(root, {verify=false, portable=false}={}) {
  const require = createRequire(join(root,'package.json'))
  const requirements = ['typescript','react','react-dom/client','vite']
  if (portable) requirements.push('@vitejs/plugin-react')
  if (verify) requirements.push('@playwright/test|playwright')
  const resolved = {}
  for (const option of requirements) {
    for (const dep of option.split('|')) {
      try {
        require.resolve(dep)
        const pkg = dep === 'react-dom/client' ? 'react-dom' : dep
        let version = null
        try { version=require(pkg + '/package.json').version } catch { /* package metadata may be private */ }
        resolved[option] = {name:pkg, version}
        break
      } catch { /* try the next available package */ }
    }
  }
  return {resolved, missing:requirements.filter(s => !resolved[s])}
}

const contentTypes = {
  '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg', '.webp':'image/webp', '.avif':'image/avif', '.gif':'image/gif',
  '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2', '.wasm':'application/wasm',
  '.mp4':'video/mp4', '.webm':'video/webm', '.mp3':'audio/mpeg', '.txt':'text/plain'
}

// A pure static origin catches missing assets and accidental API dependencies.
// Deliberately omit dev plugins, HMR, proxies and SPA fallbacks.
export async function serveStatic(directory, prefix='/playable/') {
  const root = await realpath(directory)
  const server = createServer(async (req,res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
      if (pathname === '/favicon.ico') return res.writeHead(204).end()
      if (!pathname.startsWith(prefix) || !['GET','HEAD'].includes(req.method)) return res.writeHead(404).end()
      const path = await projectFile(root,pathname.slice(prefix.length) || 'index.html')
      const bytes = await readFile(path)
      res.writeHead(200,{'Content-Type':contentTypes[extname(path).toLowerCase()] || 'application/octet-stream',
        'Content-Length':bytes.length,'Cache-Control':'no-store'})
      res.end(req.method === 'HEAD' ? undefined : bytes)
    } catch { res.writeHead(404).end() }
  })
  await new Promise((ok,fail) => { server.once('error',fail); server.listen(0,'127.0.0.1',ok) })
  return {
    url:'http://127.0.0.1:' + server.address().port + prefix,
    close:()=>new Promise(ok=>{server.close(ok); server.closeAllConnections()})
  }
}

export async function inventory(directory) {
  const files = []
  async function add(dir) {
    for (const node of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      const path = join(dir,node.name)
      if (node.isDirectory()) await add(path)
      else if (node.isFile()) {
        const bytes = await readFile(path)
        files.push({path:slash(relative(directory,path)),bytes:bytes.length,sha256:hash(bytes)})
      } else throw new Error('Unexpected link or special file in build output ' + node.name)
    }
  }
  if (!(await lstat(directory)).isDirectory()) throw new Error('Expected a standalone dist directory.')
  await add(directory)
  if (!files.some(f=>f.path==='index.html')) throw new Error('Build did not produce dist/index.html.')
  return {sha256:hash(JSON.stringify(files)),bytes:files.reduce((n,f)=>n+f.bytes,0),files}
}
