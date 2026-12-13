const { AsyncLocalStorage } = require('node:async_hooks')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createHmac, timingSafeEqual } = require('node:crypto')

const methods = new Set([
  'binhe_community', 'binhe_notice_content', 'binhe_publish_notice', 'binhe_activity',
  'binhe_neighborhood', 'binhe_mutual_aid', 'binhe_resident_invites', 'binhe_repair_assign',
  'binhe_house_picker', 'binhe_post_options', 'binhe_post_views', 'binhe_home_messages', 'binhe_notice_documents',
])

function createCommunity(db, secret) {
  const identities = new AsyncLocalStorage()
  const origin = 'https://web-local.api.tcloudbasegateway.com'
  const config = { BINHE_APPID: 'web', BINHE_ENV: 'web-local', BINHE_PHOTO_BUCKET: 'attachments', CLOUDBASE_APIKEY: secret }
  const sign = (key, expires, mode) => createHmac('sha256', secret).update(JSON.stringify([key, expires, mode])).digest('hex')
  function link(key, seconds = 180, mode = 'read') {
    const expires = Math.floor(Date.now() / 1000) + seconds
    return `/object/sign/attachments/${encodeURIComponent(key)}?expires=${expires}&mode=${mode}&token=${sign(key, expires, mode)}`
  }
  function valid(url) {
    const key = decodeURIComponent(url.pathname.split('/').at(-1))
    const expires = Number(url.searchParams.get('expires'))
    const mode = url.searchParams.get('mode')
    const token = url.searchParams.get('token') || ''
    const expected = sign(key, expires, mode)
    if (!/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(expires) || expires <= Date.now() / 1000
      || !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return null
    return { key, mode }
  }
  async function object(key) {
    const { rows } = await db.query('SELECT type,bytes FROM binhe.web_photos WHERE key=$1', [key])
    return rows[0]
  }
  async function save(key, bytes, type) {
    await db.query('INSERT INTO binhe.web_photos VALUES ($1,$2,$3) ON CONFLICT(key) DO UPDATE SET type=excluded.type,bytes=excluded.bytes',
      [key, type, Buffer.from(bytes)])
  }
  async function gateway(address, options = {}) {
    const url = new URL(address)
    if (url.origin !== origin) throw new Error('Unexpected gateway')
    const key = decodeURIComponent(url.pathname.split('/').at(-1))
    if (url.pathname.includes('/rdb/rest/rpc/')) {
      if (!methods.has(key)) throw new Error('Unknown community RPC')
      const { operation, caller, input } = JSON.parse(options.body)
      try {
        const { rows } = await db.query(`SELECT public.${key}($1,$2,$3::jsonb) AS value`, [operation, caller, input])
        const value = rows[0].value
        if (key === 'binhe_activity' && value?.rows?.length) {
          const counts = await db.query('SELECT e.id AS activity_id, coalesce(o.capacity, e.remaining + (SELECT count(*)::int FROM binhe.activity_signups s WHERE s.activity_id=e.id)) AS capacity FROM binhe.activities e LEFT JOIN binhe.activity_organizers o ON o.activity_id=e.id WHERE e.id = ANY($1::int[])', [value.rows.map(row => row.id)])
          for (const row of value.rows) {
            const capacity = counts.rows.find(c => c.activity_id === row.id)?.capacity
            if (Number.isInteger(row.remaining) && capacity >= row.remaining) row.capacity = capacity
          }
        }
        return Response.json(value)
      } catch (error) {
        if (error.code === 'PT422') return Response.json({ code: error.code, message: error.message }, { status: 422 })
        throw error
      }
    }
    if (url.pathname.includes('/upload/sign/')) return Response.json({ url: link(key, 180, 'write') })
    if (url.pathname.includes('/object/sign/')) {
      if (!options.method || options.method === 'HEAD') {
        const proof = valid(url)
        const value = proof?.mode === 'read' && await object(key)
        return new Response(value ? value.bytes : null, { status: value ? 200 : 404 })
      }
      const input = JSON.parse(options.body)
      if (Array.isArray(input.paths)) {
        return Response.json(await Promise.all(input.paths.map(async key => await object(key)
          ? { path: key, signedURL: link(key, input.expiresIn) } : { path: key, error: 'missing' })))
      }
      return await object(key) ? Response.json({ signedURL: link(key, input.expiresIn) }) : Response.json({}, { status: 404 })
    }
    if (options.method === 'DELETE') await db.query('DELETE FROM binhe.web_photos WHERE key=$1', [key])
    else await save(key, options.body, options.headers['content-type'])
    return Response.json({})
  }
  const module = { exports: {} }
  const directory = path.resolve(__dirname, '../cloudfunctions/community')
  const resolve = name => name === 'wx-server-sdk'
    ? { init() {}, getWXContext: () => identities.getStore() }
    : require(name.startsWith('./') ? path.join(directory, name) : name)
  new Function('require', 'exports', 'process', 'fetch', 'console', readFileSync(path.join(directory, 'index.js'), 'utf8'))(
    resolve, module.exports, { env: config }, gateway, console,
  )
  function localLinks(value) {
    if (typeof value === 'string') return value.replace(origin + '/v1/storages/object/sign/attachments/', '/api/attachment/')
    if (Array.isArray(value)) return value.map(localLinks)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, localLinks(entry)]))
    return value
  }
  return {
    async call(identity, action, data) {
      return localLinks(await identities.run({ OPENID: identity, APPID: 'web' }, () => module.exports.main({ action, data })))
    },
    async attachment(req, res, url) {
      const proof = valid(url)
      if (!proof) { res.writeHead(401); res.end(); return }
      if (req.method === 'PUT' && proof.mode === 'write') {
        let size = 0
        const chunks = []
        for await (const chunk of req) {
          size += chunk.length
          if (size > 2 * 1024 * 1024) { res.writeHead(413); res.end(); return }
          chunks.push(chunk)
        }
        await save(proof.key, Buffer.concat(chunks), req.headers['content-type'] || 'application/octet-stream')
        res.writeHead(200); res.end('{}'); return
      }
      if (req.method !== 'GET' || proof.mode !== 'read') { res.writeHead(405); res.end(); return }
      const value = await object(proof.key)
      if (!value) { res.writeHead(404); res.end(); return }
      if (url.searchParams.get('view') === 'text' && /\.(docx|pdf)$/i.test(proof.key)) {
        const { extractNoticeText } = require('../cloudfunctions/community/notice-document-text')
        const text = await extractNoticeText(Buffer.from(value.bytes), proof.key.split('.').at(-1))
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private,no-store' })
        res.end(JSON.stringify({ text })); return
      }
      res.writeHead(200, { 'Content-Type': value.type, 'Cache-Control': 'private,no-store' })
      res.end(Buffer.from(value.bytes))
    },
  }
}

module.exports = { createCommunity }
