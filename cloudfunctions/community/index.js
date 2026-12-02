const cloud = require('wx-server-sdk')
const { Pool } = require('pg')
const { createHash } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

let pool
function database() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL missing')
  pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 2, connectionTimeoutMillis: 4000, statement_timeout: 5000 })
  return pool
}
class UserError extends Error {}
function check(condition, message) { if (!condition) throw new UserError(message) }
const hash = value => createHash('sha256').update(value).digest('hex')
const stamp = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
})
function text(value, length, label) {
  const normalized = typeof value === 'string' ? value.trim() : ''
  check(normalized && normalized.length <= length, `请填写${label}，限 ${length} 字`)
  return normalized
}
async function rows(db, sql, values = []) { return (await db.query(sql, values)).rows }
async function one(db, sql, values) { return (await rows(db, sql, values))[0] }
async function transaction(action) {
  const db = await database().connect()
  try {
    await db.query('BEGIN')
    const value = await action(db)
    await db.query('COMMIT')
    return value
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {})
    throw error
  } finally { db.release() }
}

async function account(db, openid, lock = false) {
  const value = await one(db, `SELECT a.id,a.role,a.name,a.phone,a.active,h.address
    FROM binhe.accounts a LEFT JOIN binhe.homes h ON a.home_id=h.id
    WHERE a.openid=$1 ${lock ? 'FOR UPDATE OF a' : ''}`, [openid])
  check(!value || value.active, '此账号的社区权限已停用，请联系物业')
  return value
}
async function join(openid, data) {
  const code = text(data.code, 16, '邀请码').toUpperCase()
  const name = text(data.name, 16, '昵称')
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [openid])
    const existing = await account(db, openid, true)
    if (existing) return { id: existing.id }
    const invite = await one(db, `UPDATE binhe.invites SET uses_left=uses_left-1
      WHERE code_hash=$1 AND uses_left>0 AND expires_at>now() RETURNING role,home_id`, [hash(code)])
    check(invite, '邀请码无效或已到期，请联系物业')
    const phone = invite.role === 'resident' ? optionalPhone(data.phone) : null
    return one(db, `INSERT INTO binhe.accounts(openid,role,home_id,name,phone)
      VALUES ($1,$2,$3,$4,$5) RETURNING id`, [openid, invite.role, invite.home_id, name, phone])
  })
}
function optionalPhone(value) {
  const phone = typeof value === 'string' ? value.trim() : ''
  check(!phone || /^1\d{10}$/.test(phone), '请填写 11 位手机号')
  return phone || null
}
const visibility = `($1='office' OR ($1='worker' AND r.worker_id=$2) OR ($1='resident' AND r.owner_id=$2))`
const repairFields = 'r.id,r.owner_id,r.worker_id,r.state,r.place,r.body,a.name as author'
async function list(db, actor, currentOnly = false) {
  if (!actor) return []
  const orders = await rows(db, `SELECT ${repairFields} FROM binhe.repairs r
    JOIN binhe.accounts a ON a.id=r.owner_id WHERE ${visibility}
    ${currentOnly ? "AND r.state <> 'closed' AND ($1 <> 'office' OR r.state='waiting')" : ''}
    ORDER BY r.updated_at DESC,r.id DESC LIMIT ${currentOnly ? 1 : 100}`, [actor.role, actor.id])
  if (!orders.length) return orders
  const events = await rows(db, `SELECT repair_id,summary,created_at FROM binhe.repair_events
    WHERE repair_id=ANY($1::int[]) ORDER BY id`, [orders.map(order => order.id)])
  return orders.map(order => ({
    ...order, steps: events.filter(event => event.repair_id === order.id).map(event => ({
      time: stamp.format(event.created_at), text: event.summary, photos: []
    }))
  }))
}

function storageUrl(path) {
  const env = process.env.BINHE_ENV
  const bucket = process.env.BINHE_PHOTO_BUCKET
  if (!/^[a-z0-9-]+$/.test(env || '') || !bucket || !process.env.CLOUDBASE_APIKEY) throw new Error('Private storage configuration missing')
  return `https://${env}.api.tcloudbasegateway.com/v1/storages/object${path}/${encodeURIComponent(bucket)}`
}
async function storageRequest(url, body, type, extra = {}) {
  const response = await fetch(url, {
    method: 'POST', body, headers: { authorization: 'Bearer ' + process.env.CLOUDBASE_APIKEY, 'content-type': type, ...extra },
    signal: AbortSignal.timeout(5000)
  })
  if (!response.ok) throw new Error('Storage operation failed: ' + response.status)
  return response
}
async function uploadPhoto(value, actor, request, fingerprint) {
  if (!value) return null
  check(typeof value === 'string' && value.length <= 465000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value), '请重新选择照片')
  const bytes = Buffer.from(value, 'base64')
  check(bytes.length <= 340 * 1024, '照片超过大小限制')
  const jpg = bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))
  const png = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
  check(jpg || png, '请选择 JPG 或 PNG 照片')
  const extension = jpg ? 'jpg' : 'png'
  const key = hash(`${actor.id}:${request}:${fingerprint}`) + '.' + extension
  await storageRequest(`${storageUrl('')}/${key}`, bytes, jpg ? 'image/jpeg' : 'image/png', { 'x-upsert': 'true' })
  return key
}
async function signedPhoto(key) {
  const response = await storageRequest(`${storageUrl('/sign')}/${key}`, JSON.stringify({ expiresIn: 180 }), 'application/json')
  const payload = await response.json()
  const data = payload.data || payload
  const path = data.signedURL || data.signedUrl
  if (!path) throw new Error('Missing signed URL')
  const base = new URL(storageUrl(''))
  const route = path.startsWith('/object/') ? '/v1/storages' + path : path
  const signed = new URL(route, base)
  if (signed.protocol !== 'https:') throw new Error('Invalid signed URL')
  return signed.href
}
async function detail(db, actor, id) {
  check(actor, '请先加入小区')
  const order = await one(db, `SELECT ${repairFields} FROM binhe.repairs r JOIN binhe.accounts a ON a.id=r.owner_id
    WHERE ${visibility} AND r.id=$3`, [actor.role, actor.id, id])
  check(order, '当前账号无法查看此工单')
  const events = await rows(db, `SELECT e.* FROM binhe.repair_events e
    JOIN binhe.repairs r ON r.id=e.repair_id WHERE ${visibility} AND e.repair_id=$3 ORDER BY e.id`, [actor.role,actor.id,id])
  check(events.length, '当前账号无法查看此工单')
  const steps = await Promise.all(events.map(async event => ({
    time: stamp.format(event.created_at), text: event.summary,
    photos: event.photo_key ? [await signedPhoto(event.photo_key)] : []
  })))
  return { ...order, photos: steps[0].photos, steps }
}

async function change(openid, action, data) {
  const request = text(data.requestId, 80, '操作编号')
  check(/^[a-z0-9-]+$/i.test(request), '操作编号无效')
  const fingerprint = hash(JSON.stringify([action,data.id,data.workerId,data.place,data.body,data.outcome,data.photo]))
  return transaction(async db => {
    const actor = await account(db, openid, true)
    check(actor, '请先加入小区')
    const existing = await one(db, 'SELECT fingerprint,repair_id FROM binhe.repair_requests WHERE actor_id=$1 AND request_id=$2', [actor.id,request])
    if (existing) {
      check(existing.fingerprint === fingerprint, '提交状态已变化，请刷新工单')
      return existing.repair_id
    }
    let id = data.id
    let previous = null
    let worker = null
    let next = 'waiting'
    let summary = '居民已提交报修'
    let photo
    if (action === 'create') {
      check(actor.role === 'resident', '只有居民可以报修')
      const place = text(data.place,60,'故障位置')
      const body = text(data.body,160,'故障描述')
      photo = await uploadPhoto(data.photo, actor, request, fingerprint)
      const record = await one(db, 'INSERT INTO binhe.repairs(owner_id,state,place,body) VALUES ($1,$2,$3,$4) RETURNING id',
        [actor.id,next,place,body])
      id = record.id
    } else {
      const order = await one(db, `SELECT r.* FROM binhe.repairs r WHERE ${visibility} AND r.id=$3 FOR UPDATE`, [actor.role,actor.id,id])
      check(order, '当前账号无法处理此工单')
      previous = order.state
      worker = order.worker_id
      switch (action) {
        case 'assign': {
          check(actor.role === 'office' && previous === 'waiting', '该工单已更新，请刷新后再派单')
          const member = await one(db, "SELECT id,name FROM binhe.accounts WHERE id=$1 AND active AND role='worker'", [data.workerId])
          check(member, '请选择在岗维修人员')
          worker = member.id; next = 'assigned'; summary = '物业已派单给' + member.name
          break
        }
        case 'start':
          check(actor.role === 'worker' && previous === 'assigned', '当前工单无法开工')
          next = 'working'; summary = '维修人员已开工'
          break
        case 'result': {
          check(actor.role === 'worker' && previous === 'working', '当前工单无法填写结果')
          check(['fixed','unfixed'].includes(data.outcome), '请选择维修结果')
          const body = text(data.body,160,'维修说明')
          photo = await uploadPhoto(data.photo,actor,request,fingerprint)
          if (data.outcome === 'fixed') { next = 'repaired'; summary = '维修结果：' + body }
          else { worker = null; summary = '未修好，已退回物业：' + body }
          break
        }
        case 'confirm':
        case 'reopen':
          check(actor.role === 'resident' && previous === 'repaired', '当前工单无法确认')
          if (action === 'confirm') { next = 'closed'; summary = '居民已确认完成' }
          else { worker = null; summary = '居民反馈仍有问题，已退回物业' }
          break
        default: throw new UserError('未知操作')
      }
      await db.query('UPDATE binhe.repairs SET state=$2,worker_id=$3,updated_at=now() WHERE id=$1', [id,next,worker])
    }
    await db.query(`INSERT INTO binhe.repair_events(repair_id,actor_id,previous_state,next_state,worker_id,summary,photo_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id,actor.id,previous,next,worker,summary,photo || null])
    await db.query('INSERT INTO binhe.repair_requests VALUES ($1,$2,$3,$4)', [actor.id,request,fingerprint,id])
    return id
  })
}

async function run(identity, action, data) {
  const db = database()
  const { OPENID: openid } = identity
  if (action === 'join') return join(openid, data)
  if (['create','assign','start','result','confirm','reopen'].includes(action)) return change(openid, action, data)
  const actor = await account(db, openid)
  switch (action) {
    case 'session': return actor ? { role: actor.role, name: actor.name, phone: actor.phone, address: actor.address } : { role: 'guest' }
    case 'profile': {
      check(actor?.role === 'resident', '当前账号无法编辑资料')
      const profile = await one(db, 'UPDATE binhe.accounts SET name=$2,phone=$3 WHERE id=$1 AND active RETURNING id',
        [actor.id,text(data.name,16,'昵称'),optionalPhone(data.phone)])
      check(profile, '当前账号无法编辑资料')
      return profile
    }
    case 'home': {
      const [notices, current, upcoming] = await Promise.all([
        noticeList(db, 1), list(db, actor, true), activityList(db, 1)
      ])
      return { role: actor?.role || '', latest: notices[0] || null, current: current[0] || null, activity: upcoming[0] || null }
    }
    case 'notices': return noticeList(db,50)
    case 'activities': return activityList(db, 50)
    case 'repairs':
      check(actor, '请先加入小区')
      return { role: actor.role, orders: await list(db,actor) }
    case 'repair': return { role: actor?.role, order: await detail(db,actor,data.id) }
    case 'workers':
      check(actor?.role === 'office', '当前账号无法查询维修人员')
      return rows(db, "SELECT id,name FROM binhe.accounts WHERE role='worker' AND active ORDER BY name,id")
    default: throw new UserError('未知操作')
  }
}
async function activityList(db, count) {
  const activities = await rows(db, `SELECT id,category,title,place,starts_at,remaining FROM binhe.activities
    WHERE published AND starts_at >= now() ORDER BY starts_at,id LIMIT $1`, [count])
  return activities.map(({ starts_at, ...item }) => ({ ...item, time: stamp.format(starts_at) }))
}
function noticeList(db, count) {
  return rows(db, 'SELECT id,title,body,time_window,impact,published_at FROM binhe.notices WHERE published_at <= now() ORDER BY published_at DESC,id DESC LIMIT $1', [count])
}
exports.main = async (event = {}) => {
  try {
    const identity = cloud.getWXContext()
    check(identity.OPENID && process.env.BINHE_APPID && identity.APPID === process.env.BINHE_APPID, '请在本社区微信小程序中打开')
    const value = await run(identity, event.action, event.data || {})
    return { ok: true, value }
  } catch (error) {
    if (!(error instanceof UserError)) console.error('community request failed', error.code || error.name)
    return { ok: false, message: error instanceof UserError ? error.message : '社区服务暂不可用，请稍后重试' }
  }
}
