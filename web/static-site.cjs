const { createHash } = require('node:crypto')
const { gzipSync } = require('node:zlib')
const { readFile } = require('node:fs/promises')
const path = require('node:path')

// The public files are immutable within one running release. Keep all API paths
// outside this map, including photos, signed attachments and user sessions.
async function staticSite(root, files, native) {
  const resources = new Map()
  function add(name, type, content) {
    const raw = Buffer.from(content)
    const version = createHash('sha256').update(raw).digest('hex').slice(0,16)
    const gzip = type.startsWith('text/') ? gzipSync(raw) : null
    resources.set(name, {type, raw, version, gzip})
  }
  for (const [name,[file,type]] of Object.entries(files)) {
    if (!type.startsWith('text/html')) add(name,type,await readFile(path.join(root,file)))
  }
  add('/native-base.css','text/css; charset=utf-8',native.css)
  add('/native-source.js','text/javascript; charset=utf-8',native.script)
  for (const [name,[file,type]] of Object.entries(files)) {
    if (!type.startsWith('text/html')) continue
    const html = (await readFile(path.join(root,file),'utf8')).replace(
      /(src|href)="(\/[^"]+\.(?:js|css))"/g,
      (_,attr,url) => attr+'="'+url+'?v='+resources.get(url).version+'"')
    add(name,type,html)
    if (file==='web/index.html') add('guest',type,html.replace('<html ','<html data-guest '))
  }
  return function serve(req,res,url) {
    let name = url.pathname
    if (name === '/' && !/Android|iPhone|iPad|iPod|Mobile|IEMobile/i.test(req.headers['user-agent']||'') &&
        req.headers['sec-ch-ua-mobile'] !== '?1') name='/workbench'
    if (['/login','/workbench'].includes(name) && !/(?:^|;\s*)binhe_session=/.test(req.headers.cookie||'')) name='guest'
    const item = resources.get(name)
    if (!item) return false
    const html = item.type.startsWith('text/html')
    const compressed = item.gzip && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding']||'')
    const versioned = !html && url.searchParams.get('v') === item.version
    res.setHeader('Content-Type',item.type)
    res.setHeader('Vary',html?'Accept-Encoding, User-Agent, Sec-CH-UA-Mobile':'Accept-Encoding')
    res.setHeader('Cache-Control',html?'private, no-store':versioned?'public, max-age=31536000, immutable':'no-cache')
    if (compressed) res.setHeader('Content-Encoding','gzip')
    res.end(compressed ? item.gzip : item.raw)
    return true
  }
}
module.exports={staticSite}
