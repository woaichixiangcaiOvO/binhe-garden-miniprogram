const { randomBytes, randomUUID, scrypt } = require('node:crypto')
const derive = require('node:util').promisify(scrypt)
const { PGlite } = require('@electric-sql/pglite')
const { createCommunity } = require('./community.cjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const names = { resident: '滨和居民', office: '物业管家', worker: '维修师傅' }
function reject(message) { throw Object.assign(new Error(message), { status: 422 }) }
function password(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 64 || !value.trim()) reject('请输入 8–64 位密码')
  return value
}
async function prepare(db, install) {
  await install(db)
  await db.exec(`
    CREATE TABLE binhe.class_roles (
      login text NOT NULL REFERENCES binhe.web_users(login),
      role text NOT NULL CHECK (role IN ('resident','office','worker')),
      identity text UNIQUE NOT NULL REFERENCES binhe.accounts(openid),
      PRIMARY KEY(login, role)
    );
    CREATE UNIQUE INDEX classroom_room ON binhe.accounts(home_id) WHERE home_id IS NOT NULL;
    INSERT INTO binhe.homes(address)
    SELECT b||'幢'||u||'单元'||f||'0'||r||'室'
    FROM generate_series(1,12) b, generate_series(1,2) u, generate_series(1,18) f, generate_series(1,4) r
    ON CONFLICT DO NOTHING;
  `)
  await db.query("INSERT INTO binhe.web_settings VALUES ('invite-key',$1)", [randomBytes(32).toString('hex')])
}
async function open(originalPath, install) {
  const memory = originalPath === 'memory://'
  const dir = memory ? originalPath : originalPath + '-classroom-v1'
  if (!memory && !(await fs.stat(dir).catch(e => { if (e.code !== 'ENOENT') throw e }))) {
    const fresh = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'binhe-demo-'))
    const seed = new PGlite(fresh)
    await prepare(seed, install)
    await seed.close()
    const stage = path.join(await fs.mkdtemp(dir + '-init-'), 'db')
    await require('./rebuild-catalog.cjs').copyTree(fresh, stage)
    await fs.rename(stage, dir)
  }
  if (!memory) await fs.access(path.join(dir, 'global/pg_control'))
  const hosted = originalPath === '/mnt/workspace/binhe-web' || (!memory && process.env.BINHE_VERIFY_CLASSROOM === '1')
  const live = hosted ? await require('./rebuild-catalog.cjs').rebuild(dir, dir+'-verified-20261217', fresh => prepare(fresh, install), true) : dir
  const db = new PGlite(live, {onStderr(line) {
    if (/PANIC|FATAL|could not read|invalid checkpoint/i.test(line)) console.error('Classroom startup:',line.slice(0,180))
    return false
  }})
  if (memory) await prepare(db, install)
  const { rows } = await db.query("SELECT value FROM binhe.web_settings WHERE key='invite-key'")
  await db.query('SELECT login FROM binhe.web_users WHERE login=$1', [''])
  console.log('Classroom ready')
  return { db, community: createCommunity(db, rows[0].value) }
}
async function activate(tx, login, role) {
  if (typeof role !== 'string' || !Object.hasOwn(names, role)) reject('请选择住户、物业或维修')
  let identity = (await tx.query('SELECT identity FROM binhe.class_roles WHERE login=$1 AND role=$2', [login, role])).rows[0]?.identity
  if (!identity) {
    let room = null
    if (role === 'resident') {
      room = (await tx.query('SELECT id FROM binhe.homes h WHERE NOT EXISTS (SELECT 1 FROM binhe.accounts a WHERE a.home_id=h.id) ORDER BY random() LIMIT 1')).rows[0]?.id
      if (!room) reject('虚拟住房已分配完，请先选择其他角色')
    }
    identity = 'demo:' + randomUUID()
    const id = (await tx.query('INSERT INTO binhe.accounts(openid,role,home_id,name) VALUES ($1,$2,$3,$4) RETURNING id', [identity,role,room,names[role]])).rows[0].id
    await tx.query('UPDATE binhe.accounts SET name=$1 WHERE id=$2', [names[role] + String(id).padStart(3,'0'), id])
    await tx.query('INSERT INTO binhe.class_roles VALUES ($1,$2,$3)', [login,role,identity])
  }
  await tx.query('DELETE FROM binhe.web_sessions WHERE login=$1', [login])
  return (await tx.query('UPDATE binhe.web_users SET identity=$1 WHERE login=$2 RETURNING *', [identity,login])).rows[0]
}
async function signup(db, login, input) {
  if (login.length < 4 || login.length > 20) reject('用户名须为 4–20 位')
  if (password(input.password) !== input.confirm) reject('两次密码不一致')
  const salt = randomBytes(16).toString('hex')
  const hash = (await derive(input.password, salt, 64)).toString('hex')
  return db.transaction(async tx => {
    const result = await tx.query('INSERT INTO binhe.web_users(login,identity,salt,password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING login', [login,randomUUID(),salt,hash])
    if (!result.rows.length) reject('用户名已被使用，请换一个')
    return activate(tx, login, input.role)
  })
}
module.exports = { open, activate, signup, password }
