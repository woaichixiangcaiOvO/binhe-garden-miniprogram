const { createServer } = require('node:http')
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto')
const { readFile } = require('node:fs/promises')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

const root = path.resolve(__dirname, '..')
const accounts = {
  resident: { name: '体验居民', password: process.env.BINHE_RESIDENT_PASSWORD },
  office: { name: '体验物业', password: process.env.BINHE_OFFICE_PASSWORD },
  worker: { name: '体验维修员', password: process.env.BINHE_WORKER_PASSWORD },
}
const digest = value => createHash('sha256').update(value).digest()
const readActions = new Set(['session', 'repairs', 'repair', 'workers'])
const writeActions = new Set(['create', 'assign', 'start', 'result', 'confirm', 'reopen'])
const files = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
  '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'],
  '/welcome.jpg': ['miniprogram/assets/binbin-welcome.jpg', 'image/jpeg'],
}
const maxPhoto = 2 * 1024 * 1024
const secure = process.env.BINHE_HTTPS === '1'

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') fail(415, '请求格式无效')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > Math.ceil(maxPhoto * 4 / 3) + 8192) fail(413, '图片不能超过 2 MB')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString())
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  fail(400, '请求格式无效')
}

function field(value, limit, label) {
  const input = typeof value === 'string' ? value.trim() : ''
  if (!input || [...input].length > limit) fail(422, `请填写${label}（最多 ${limit} 字）`)
  return input
}

function integer(value) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 2147483647) fail(422, '请选择有效的记录')
  return number
}

function image(input) {
  if (!input) return null
  const match = typeof input === 'string' && /^data:image\/(jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(input)
  if (!match) fail(422, '请选择 JPEG、PNG 或 WebP 图片')
  const bytes = Buffer.from(match[2], 'base64')
  const type = match[1].toLowerCase()
  const valid = {
    jpeg: bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
    png: bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    webp: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  }
  if (bytes.length > maxPhoto || !valid[type]) fail(422, '图片格式无效或超过 2 MB')
  return { bytes, type: `image/${type}` }
}

async function rpc(db, action, login, input = {}) {
  const { rows } = await db.query('SELECT public.binhe_community($1, $2, $3::jsonb) AS result',
    [action, `web-${login}`, JSON.stringify(input)])
  return rows[0].result
}

async function update(db, login, action, data) {
  const input = { requestId: field(data.requestId, 64, '请求编号') }
  if (action !== 'create') input.id = integer(data.id)
  if (action === 'create') input.place = field(data.place, 80, '报修地点')
  if (action === 'create' || action === 'result') input.body = field(data.body, 500, '说明')
  if (action === 'assign') input.workerId = integer(data.workerId)
  if (action === 'result') {
    if (!['fixed', 'unfixed'].includes(data.outcome)) fail(422, '请选择维修结果')
    input.outcome = data.outcome
  }
  const photo = ['create', 'result'].includes(action) ? image(data.photo) : null
  input.fingerprint = digest(JSON.stringify([action, input, photo?.type, photo && digest(photo.bytes).toString('hex')])).toString('hex')
  if (photo) input.photoKey = digest(JSON.stringify([login, input.requestId])).toString('hex')
  return db.transaction(async tx => {
    const id = await rpc(tx, action, login, input)
    if (photo) await tx.query('INSERT INTO binhe.web_photos VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [input.photoKey, photo.type, photo.bytes])
    return { id }
  })
}

async function initialize() {
  const passwords = Object.values(accounts).map(account => account.password)
  if (passwords.some(password => !password || password.length < 12) || new Set(passwords).size !== passwords.length) {
    throw new Error('请设置三个不同的 BINHE_*_PASSWORD，每个至少 12 位')
  }
  const db = new PGlite(process.env.BINHE_WEB_DATA || path.join(root, '.web-data'))
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END $$;
  `)
  for (const file of ['001_formal.sql', '002_cloudbase_rpc.sql']) {
    await db.exec(await readFile(path.join(root, 'database', file), 'utf8'))
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS binhe.web_photos (key text PRIMARY KEY, type text NOT NULL, bytes bytea NOT NULL);
    INSERT INTO binhe.homes(address) VALUES ('Web 测试房屋') ON CONFLICT DO NOTHING;
  `)
  for (const [login, account] of Object.entries(accounts)) {
    await db.query(`
      INSERT INTO binhe.accounts(openid, role, name, home_id)
      VALUES ($1, $2, $3, (SELECT id FROM binhe.homes WHERE address = 'Web 测试房屋' AND $2 = 'resident'))
      ON CONFLICT (openid) DO NOTHING
    `, [`web-${login}`, login, account.name])
  }
  return db
}

async function main() {
  const db = await initialize()
  const sessions = new Map()
  const duration = 8 * 60 * 60
  const cookie = (token, age) => `binhe_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'")
    try {
      const url = new URL(req.url, 'http://localhost')
      const file = Object.hasOwn(files, url.pathname) && files[url.pathname]
      if (req.method === 'GET' && file) {
        const bytes = await readFile(path.join(root, file[0]))
        res.writeHead(200, { 'Content-Type': file[1] })
        return res.end(bytes)
      }
      const token = /(?:^|;\s*)binhe_session=([a-f0-9]+)(?:;|$)/.exec(req.headers.cookie || '')?.[1]
      const session = sessions.get(token)
      if (session?.expires <= Date.now()) sessions.delete(token)
      if (req.method === 'POST' && url.pathname === '/api/login') {
        const { login, password } = await body(req)
        const account = Object.hasOwn(accounts, login) && accounts[login]
        if (!account || typeof password !== 'string' || !timingSafeEqual(digest(password), digest(account.password))) {
          fail(401, '账号或口令不正确')
        }
        for (const [key, value] of sessions) if (value.expires <= Date.now()) sessions.delete(key)
        sessions.delete(token)
        const next = randomBytes(32).toString('hex')
        sessions.set(next, { login, expires: Date.now() + duration * 1000 })
        res.setHeader('Set-Cookie', cookie(next, duration))
        return json(res, 200, await rpc(db, 'session', login))
      }
      if (!url.pathname.startsWith('/api/')) fail(404, '页面不存在')
      if (!sessions.has(token)) fail(401, '请先登录')
      const { login } = session
      if (req.method === 'POST' && url.pathname === '/api/logout') {
        await body(req)
        sessions.delete(token)
        res.setHeader('Set-Cookie', cookie('', 0))
        return json(res, 200, {})
      }
      const photo = /^\/api\/photo\/(\d+)\/([a-f0-9]{64})$/.exec(url.pathname)
      if (req.method === 'GET' && photo) {
        const { order } = await rpc(db, 'repair', login, { id: integer(photo[1]) })
        if (!order.steps.some(step => step.photo_key === photo[2])) fail(404, '找不到图片')
        const { rows } = await db.query('SELECT type,bytes FROM binhe.web_photos WHERE key = $1', [photo[2]])
        if (!rows[0]) fail(404, '找不到图片')
        res.writeHead(200, { 'Content-Type': rows[0].type, 'Cache-Control': 'private, no-store' })
        return res.end(Buffer.from(rows[0].bytes))
      }
      const action = url.pathname.slice('/api/'.length)
      if (req.method === 'GET' && readActions.has(action)) {
        const args = action === 'repair' ? { id: integer(url.searchParams.get('id')) } : {}
        return json(res, 200, await rpc(db, action, login, args))
      }
      if (req.method === 'POST' && writeActions.has(action)) return json(res, 200, await update(db, login, action, await body(req)))
      fail(404, '页面不存在')
    } catch (error) {
      const status = error.status || (error.code === 'PT422' ? 422 : 500)
      if (status === 500) console.error(error.code || error.name)
      if (!res.headersSent && !res.destroyed) json(res, status, { error: status === 500 ? '服务暂时无法处理，请稍后重试' : error.message })
    }
  })
  server.listen(Number(process.env.PORT || 4173), process.env.HOST || '127.0.0.1', () => {
    console.log(`滨和花园 Web · 端口 ${server.address().port}`)
  })
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
