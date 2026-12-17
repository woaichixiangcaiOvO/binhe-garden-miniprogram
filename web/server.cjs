const { createServer } = require('node:http')
const { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto')
const { promisify } = require('node:util')
const { readFile, readdir } = require('node:fs/promises')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { createCommunity } = require('./community.cjs')
const { build } = require('./build-native.cjs')

const root = path.resolve(__dirname, '..')
const digest = value => createHash('sha256').update(value).digest()
const derivePassword = promisify(scrypt)
const readActions = new Set(['session', 'repairs', 'repair', 'workers'])
const writeActions = new Set(['create', 'assign', 'start', 'result', 'confirm', 'reopen'])
const files = {
  '/mobile':['web/native.html','text/html; charset=utf-8'],
  '/panel':['web/panel.html','text/html; charset=utf-8'],
  '/panel.css':['web/panel.css','text/css; charset=utf-8'],
  '/device.js':['web/device.js','text/javascript; charset=utf-8'],
  '/desk.js':['web/desk.js','text/javascript; charset=utf-8'],
  '/desk.css':['web/desk.css','text/css; charset=utf-8'],
  '/': ['web/native.html', 'text/html; charset=utf-8'],
  '/login': ['web/index.html', 'text/html; charset=utf-8'],
  '/workbench': ['web/index.html', 'text/html; charset=utf-8'],
  '/mobile3.js':['web/mobile3.js','text/javascript; charset=utf-8'],
  '/mobile3.css':['web/mobile3.css','text/css; charset=utf-8'],
  '/native.js': ['web/native.js', 'text/javascript; charset=utf-8'],
  '/native.css': ['web/native.css', 'text/css; charset=utf-8'],
  '/motion.css': ['web/motion.css', 'text/css; charset=utf-8'],
  '/motion.js': ['web/motion.js', 'text/javascript; charset=utf-8'],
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
  if (action === 'assign') return invoke(db, 'public.binhe_repair_assign', action, login, input)
  return invoke(db, 'public.binhe_community', action, login, input)
}

// One round trip for desktop details, using the same per-user checks as the individual reads.
async function deskOrder(db,login,id){
  const {role,order}=await rpc(db,'repair',login,{id})
  const workers=role==='office'&&order.state==='waiting'?await rpc(db,'workers',login):[]
  return {order,workers}
}

async function invoke(db, fn, ...args) {
  args[args.length - 1] = JSON.stringify(args.at(-1))
  const sqlArgs = args.map((_, index) => '$' + (index + 1)).join(',')
  const { rows } = await db.query(`SELECT ${fn}(${sqlArgs}) AS result`, args)
  return rows[0].result
}

function username(value) {
  const normalized = typeof value === 'string' && value.trim().toLowerCase()
  if (!normalized || !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(normalized)) fail(422, '账号须为 3–32 位字母、数字、点、连字符或下划线')
  return normalized
}

function passwordValue(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) fail(422, '密码须为 12–128 个字符')
  return password
}

async function register(db, data) {
  const login = username(data.login)
  const name = field(data.name, 30, '姓名或昵称')
  const phone = typeof data.phone === 'string' ? data.phone.trim() : ''
  if (phone && !/^1\d{10}$/.test(phone)) fail(422, '请填写 11 位手机号')
  const code = typeof data.code === 'string' ? data.code.trim().toUpperCase() : ''
  if (!/^[A-F0-9]{16}$/.test(code)) fail(422, '请输入 16 位邀请码')
  const salt = randomBytes(16).toString('hex')
  const hash = (await derivePassword(passwordValue(data.password), salt, 64)).toString('hex')
  const identity = 'web:' + randomUUID()
  try {
    await db.transaction(async tx => {
      await tx.query('INSERT INTO binhe.web_users(login, identity, salt, password_hash) VALUES ($1,$2,$3,$4)',
        [login, identity, salt, hash])
      await rpc(tx, 'join', identity, { codeHash: digest(code).toString('hex'), name, phone })
    })
  } catch (error) {
    if (error.code === '23505') fail(409, '该登录账号已存在，请换一个')
    throw error
  }
  return { identity, admin: false }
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

async function installSchema(db) {
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END $$;
  `)
  const migrations = (await readdir(path.join(root, 'database'))).filter(file => /^\d+.*\.sql$/.test(file)).sort()
  for (const file of migrations) {
    await db.exec(await readFile(path.join(root, 'database', file), 'utf8'))
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS binhe.web_photos (key text PRIMARY KEY, type text NOT NULL, bytes bytea NOT NULL);
    CREATE TABLE IF NOT EXISTS binhe.web_users (
      login text PRIMARY KEY, identity text UNIQUE NOT NULL, salt text NOT NULL,
      password_hash text NOT NULL, admin boolean NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS binhe.web_sessions (
      token_hash text PRIMARY KEY, login text NOT NULL REFERENCES binhe.web_users,
      expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS binhe.web_settings (key text PRIMARY KEY, value text NOT NULL);
  `)
}

async function initialize() {
  const source = process.env.BINHE_WEB_DATA || path.join(root, '.web-formal-data')
  const hosted = source === '/mnt/workspace/binhe-web'
  const data = hosted
    ? await require('./rebuild-catalog.cjs').rebuild(source + '-recovered-20261213', source + '-catalog-20261213', installSchema)
    : source
  let starting = true
  const db = new PGlite(data, {
    onStderr(line) {
      if (starting && /FATAL|PANIC|ERROR|could not|invalid|denied/i.test(line)) {
        console.error('Database startup:', line.slice(0, 240))
      }
      return false
    }
  })
  await db.waitReady
  starting = false
  if (!hosted) await installSchema(db)
  await db.query("INSERT INTO binhe.web_settings VALUES ('invite-key',$1) ON CONFLICT DO NOTHING", [randomBytes(32).toString('hex')])
  const { rows: admins } = await db.query('SELECT login FROM binhe.web_users WHERE admin LIMIT 1')
  if (!admins.length) {
    const login = username(process.env.BINHE_ADMIN_LOGIN)
    const password = passwordValue(process.env.BINHE_ADMIN_PASSWORD)
    const salt = randomBytes(16).toString('hex')
    const hash = (await derivePassword(password, salt, 64)).toString('hex')
    await db.query('INSERT INTO binhe.web_users VALUES ($1,$2,$3,$4,true)', [login, 'web:' + randomUUID(), salt, hash])
  }
  return db
}

async function main() {
  const db = await initialize()
  const { rows: settings } = await db.query("SELECT value FROM binhe.web_settings WHERE key='invite-key'")
  const inviteKey = settings[0].value
  const community = createCommunity(db, inviteKey)
  const original = { db, community }
  const classroom = require('./classroom.cjs')
  const ready = classroom.open(process.env.BINHE_WEB_DATA || path.join(root, '.web-formal-data'), installSchema)
  ready.catch(error => console.error('Classroom unavailable:', error.code || error.name, error.message.slice(0,150)))
  async function classroomStore() {
    try { return await ready }
    catch { fail(503, '课堂体验服务暂时不可用，请稍后重试。无需重新注册。') }
  }
  const serveStatic = await require('./static-site.cjs').staticSite(root,files,build())
  const attempts = new Map()
  const duration = 8 * 60 * 60
  const cookie = (token, age) => `binhe_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self' https://apis.map.qq.com; object-src 'none'; frame-ancestors 'self' https://modelscope.cn https://www.modelscope.cn; base-uri 'none'")
    try {
      const url = new URL(req.url, 'http://localhost')
      if (req.method === 'GET' && serveStatic(req,res,url)) return
      if (req.method === 'GET' && /^\/assets\/[a-zA-Z0-9._-]+$/.test(url.pathname)) {
        const asset = await readFile(path.join(root, 'miniprogram', url.pathname.slice(1)))
        const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[path.extname(url.pathname)]
        if (!type) fail(404, '图片不存在')
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' })
        return res.end(asset)
      }
      const token = /(?:^|;\s*)binhe_session=([a-f0-9]+)(?:;|$)/.exec(req.headers.cookie || '')?.[1]
      const authRequest = req.method === 'POST' && ['/api/login','/api/classroom','/api/register'].includes(url.pathname)
      let demo = !authRequest && token?.length === 66
      let { db, community } = demo ? await classroomStore() : original
      if (url.pathname.startsWith('/api/attachment/')) return await community.attachment(req, res, url)

      const tokenHash = token && digest(token).toString('hex')
      const sessionResult = authRequest ? null : tokenHash && await db.query(`
        SELECT u.* FROM binhe.web_sessions s JOIN binhe.web_users u USING(login)
        WHERE s.token_hash=$1 AND s.expires_at>now()
      `, [tokenHash])
      const session = sessionResult?.rows[0]
      const profile = account => account.admin ? { role: 'admin', name: '运营管理员' } : rpc(db, 'session', account.identity)
      async function signIn(account, login) {
        const accountProfile = await profile(account)
        const next = randomBytes(demo ? 33 : 32).toString('hex')
        await db.query('DELETE FROM binhe.web_sessions WHERE token_hash=$1 OR expires_at<=now()', [tokenHash ?? null])
        await db.query('INSERT INTO binhe.web_sessions VALUES ($1,$2,now()+make_interval(secs=>$3))',
          [digest(next).toString('hex'), login, duration])
        res.setHeader('Set-Cookie', cookie(next, duration))
        return json(res, 200, demo ? { ...accountProfile, classroom: true } : accountProfile)
      }
      if (req.method === 'POST' && ['/api/login', '/api/register', '/api/classroom'].includes(url.pathname)) {
        const key = url.pathname + req.socket.remoteAddress
        const now = Date.now()
        for (const [address, attempt] of attempts) if (attempt.until <= now) attempts.delete(address)
        const attempt = attempts.get(key) || { count: 0, until: now + 60_000 }
        if (attempt.count >= (url.pathname === '/api/classroom' ? 90 : 25) || (attempts.size >= 10000 && !attempts.has(key))) fail(429, '操作过于频繁，请稍后再试')
        attempt.count++
        attempts.set(key, attempt)
      }
      if (req.method === 'POST' && url.pathname === '/api/login') {
        const { login, password } = await body(req)
        const normalized = username(login)
        const query = 'SELECT * FROM binhe.web_users WHERE login=$1'
        let account = (await original.db.query(query, [normalized])).rows[0]
        demo = !account
        db = demo ? (await classroomStore()).db : original.db
        if (demo) account = (await db.query(query, [normalized])).rows[0]
        const hash = await derivePassword(demo ? classroom.password(password) : passwordValue(password), account?.salt ?? inviteKey, 64)
        if (!account || !timingSafeEqual(hash, Buffer.from(account.password_hash, 'hex'))) {
          fail(401, '账号或密码不正确')
        }
        return await signIn(account, normalized)
      }
      if (req.method === 'POST' && url.pathname === '/api/classroom') {
        const input = await body(req)
        const name = username(input.login)
        if ((await original.db.query('SELECT 1 FROM binhe.web_users WHERE login=$1', [name])).rows.length) fail(422, '用户名已被使用，请换一个')
        demo = true
        db = (await classroomStore()).db
        return await signIn(await classroom.signup(db, name, input), name)
      }
      if (req.method === 'POST' && url.pathname === '/api/register') {
        const data = await body(req)
        demo = false
        db = original.db
        if ((await (await classroomStore()).db.query('SELECT 1 FROM binhe.web_users WHERE login=$1', [username(data.login)])).rows.length) fail(422, '用户名已被使用，请换一个')
        return await signIn(await register(db, data), username(data.login))
      }
      if (!url.pathname.startsWith('/api/')) fail(404, '页面不存在')
      if (!session) fail(401, '请先登录')
      if (req.method === 'POST' && url.pathname === '/api/experience-role') {
        if (!demo) fail(403, '仅限课堂体验账号')
        const { role } = await body(req)
        const switched = await db.transaction(tx => classroom.activate(tx, session.login, role))
        return await signIn(switched, session.login)
      }
      if (demo && ['/api/resident-invite','/api/invite-homes'].includes(url.pathname)) fail(403, '课堂体验无需邀请码')
      const login = session.identity
      if (req.method === 'POST' && url.pathname === '/api/logout') {
        await body(req)
        await db.query('DELETE FROM binhe.web_sessions WHERE token_hash=$1', [tokenHash])
        res.setHeader('Set-Cookie', cookie('', 0))
        return json(res, 200, {})
      }
      if (req.method === 'GET' && url.pathname === '/api/session') return json(res, 200, { ...await profile(session), ...(demo ? { classroom: true } : {}) })
      if (req.method === 'POST' && url.pathname === '/api/community') {
        if (session.admin) fail(403, '请使用社区业务账号')
        const { action, data } = await body(req)
        if (typeof action !== 'string' || action.length > 80) fail(422, '操作无效')
        if (demo && ['inviteHomes','inviteHousePicker','inviteIssue','join'].includes(action)) fail(403, '课堂体验无需邀请码')
        return json(res, 200, await community.call(login, action, data || {}))
      }
      if (session.admin) {
        if(req.method==='GET'&&url.pathname==='/api/desk-start')return json(res,200,{account:await profile(session)})
        if (req.method === 'GET' && url.pathname === '/api/staff') {
          const { rows } = await db.query(`
            SELECT a.id, a.name, a.role, a.active, u.login
            FROM binhe.accounts a JOIN binhe.web_users u ON u.identity=a.openid
            WHERE a.role IN ('office','worker') ORDER BY a.id
          `)
          return json(res, 200, rows)
        }
        if (req.method !== 'POST') fail(404, '页面不存在')
        const input = await body(req)
        if (url.pathname === '/api/home-create') {
          const address = field(input.address, 80, '房屋门牌')
          await db.query('INSERT INTO binhe.homes(address) VALUES ($1) ON CONFLICT DO NOTHING', [address])
          return json(res, 200, { address })
        }
        if (url.pathname === '/api/staff-invite') {
          if (!['office', 'worker'].includes(input.role)) fail(422, '请选择员工角色')
          const code = randomBytes(8).toString('hex').toUpperCase()
          const expiresAt = new Date(Date.now() + 3 * 86400_000).toISOString()
          await invoke(db, 'binhe.administer_staff', 'staffInvite', { role: input.role, codeHash: digest(code).toString('hex'), expiresAt })
          return json(res, 200, { code, expiresAt, usesLeft: 1 })
        }
        if (url.pathname === '/api/staff-status') {
          if (typeof input.active !== 'boolean') fail(422, '请选择员工状态')
          await invoke(db, 'binhe.administer_staff', 'setStaffActive', {
            id: integer(input.id), active: input.active, reason: field(input.reason, 160, '调整原因'),
          })
          return json(res, 200, {})
        }
        fail(404, '页面不存在')
      }
      if (req.method === 'GET' && url.pathname === '/api/invite-homes') {
        const query = field(url.searchParams.get('q'), 80, '门牌关键词')
        return json(res, 200, await invoke(db, 'public.binhe_resident_invites', 'inviteHomes', login, { query }))
      }
      if (req.method === 'POST' && url.pathname === '/api/resident-invite') {
        const data = await body(req)
        const requestId = field(data.requestId, 64, '请求编号')
        const code = createHmac('sha256', inviteKey).update(JSON.stringify([login, requestId])).digest('hex').slice(0, 16).toUpperCase()
        const input = { requestId, codeHash: digest(code).toString('hex'), homeId: integer(data.homeId),
          uses: integer(data.uses), days: integer(data.days) }
        const invitation = await invoke(db, 'public.binhe_resident_invites', 'inviteIssue', login, input)
        return json(res, 200, { ...invitation, code })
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
      if(req.method==='GET' && url.pathname==='/api/desk-order'){
        return json(res,200,await deskOrder(db,login,integer(url.searchParams.get('id'))))
      }
      if(req.method==='GET' && url.pathname==='/api/desk-start'){
        const account={...await profile(session),...(demo?{classroom:true}:{})}
        const {orders}=await rpc(db,'repairs',login)
        const priority=account.role==='resident'?'repaired':'waiting'
        const first=orders.find(o=>o.state===priority)||orders.find(o=>o.state!=='closed')||orders[0]
        const initial=first&&account.role!=='worker'?await deskOrder(db,login,first.id):null
        return json(res,200,{account,orders,initial})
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
      if (status === 500) console.error('API failure',req.url.split('?')[0],error.code || error.name, error instanceof WebAssembly.RuntimeError ? error.message.slice(0,100) : '')
      if (!res.headersSent && !res.destroyed) json(res, status, { error: status === 500 ? '服务暂时无法处理，请稍后重试' : error.message })
    }
  })
  process.once('SIGTERM', () => {
    server.close(async () => {
      await Promise.all([db.close(), ready.then(room => room.db.close()).catch(() => {})])
      process.exit(0)
    })
  })
  server.listen(Number(process.env.PORT || 4173), process.env.HOST || '127.0.0.1', () => {
    console.log(`滨和花园 Web · 端口 ${server.address().port}`)
  })
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
