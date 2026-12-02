const cloud = require('wx-server-sdk')
const { createHash } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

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
function phone(value) {
  return typeof value === 'string' ? value.trim() : ''
}
function positiveId(value) {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null
}
function gateway() {
  const env = process.env.BINHE_ENV
  if (!/^[a-z0-9-]+$/.test(env || '') || !process.env.CLOUDBASE_APIKEY) throw new Error('Gateway configuration missing')
  return `https://${env}.api.tcloudbasegateway.com`
}
async function rpc(operation, caller, input, method = 'binhe_community') {
  const response = await fetch(gateway() + '/v1/rdb/rest/rpc/' + method, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + process.env.CLOUDBASE_APIKEY, 'content-type': 'application/json' },
    body: JSON.stringify({ operation, caller, input }),
    signal: AbortSignal.timeout(2500)
  })
  const value = await response.json()
  if (response.status === 422 && value.code === 'PT422') throw new UserError(value.message)
  if (!response.ok) throw new Error('Database operation failed: ' + response.status, { cause: value.code })
  return value
}
function storageUrl(path) {
  const bucket = process.env.BINHE_PHOTO_BUCKET
  if (!bucket) throw new Error('Private storage configuration missing')
  return `${gateway()}/v1/storages/object${path}/${encodeURIComponent(bucket)}`
}
async function storageRequest(url, body, type, extra = {}) {
  const response = await fetch(url, {
    method: 'POST', body, headers: { authorization: 'Bearer ' + process.env.CLOUDBASE_APIKEY, 'content-type': type, ...extra },
    signal: AbortSignal.timeout(2500)
  })
  if (!response.ok) throw new Error('Storage operation failed: ' + response.status)
  return response
}
async function uploadPhoto(value, openid, request, fingerprint) {
  if (!value) return null
  check(typeof value === 'string' && value.length <= 465000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value), '请重新选择照片')
  const bytes = Buffer.from(value, 'base64')
  check(bytes.length <= 340 * 1024, '照片超过大小限制')
  const jpg = bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))
  const png = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
  check(jpg || png, '请选择 JPG 或 PNG 照片')
  const extension = jpg ? 'jpg' : 'png'
  const key = hash(`${openid}:${request}:${fingerprint}`) + '.' + extension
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
async function formatOrder(order, detail = false) {
  if (!order) return null
  const steps = await Promise.all(order.steps.map(async step => ({
    time: stamp.format(new Date(step.created_at)), text: step.summary,
    photos: step.photo_key ? [await signedPhoto(step.photo_key)] : []
  })))
  return detail ? { ...order, steps, photos: steps[0].photos } : { ...order, steps }
}
function formatActivity(item) {
  if (!item) return null
  const { starts_at, ...activity } = item
  return { ...activity, time: stamp.format(new Date(starts_at)) }
}

async function change(openid, action, data) {
  const requestId = text(data.requestId, 80, '操作编号')
  check(/^[a-z0-9-]+$/i.test(requestId), '操作编号无效')
  const fingerprint = hash(JSON.stringify([action,data.id,data.workerId,data.place,data.body,data.outcome,data.photo]))
  const input = { requestId, fingerprint, id: positiveId(data.id), workerId: positiveId(data.workerId) }
  if (action === 'create') {
    input.place = text(data.place,60,'故障位置')
    input.body = text(data.body,160,'故障描述')
  } else if (action === 'result') {
    check(['fixed','unfixed'].includes(data.outcome), '请选择维修结果')
    input.outcome = data.outcome
    input.body = text(data.body,160,'维修说明')
  }
  if (data.photo && ['create','result'].includes(action)) {
    const existing = await rpc(action, openid, { ...input, phase: 'prepare' })
    if (existing !== null) return existing
    input.photoKey = await uploadPhoto(data.photo, openid, requestId, fingerprint)
  }
  return rpc(action, openid, input)
}

async function run(identity, action, data) {
  const openid = identity.OPENID
  if (['create','assign','start','result','confirm','reopen'].includes(action)) return change(openid, action, data)
  if (['activityBoard','groupMembership','activityRsvp','activityCreate'].includes(action)) {
    return runActivity(openid, action, data)
  }
  if (action === 'noticePublish') {
    const kind = data.kind
    check(['maintenance','daily'].includes(kind), '请选择通知类型')
    const requestId = text(data.requestId, 80, '操作编号')
    check(/^[a-z0-9-]+$/i.test(requestId), '操作编号无效')
    const input = { kind, requestId, title: text(data.title, 50, '通知标题'), body: text(data.body, 500, '通知正文') }
    if (kind === 'maintenance') {
      input.timeWindow = text(data.timeWindow, 60, '检修时间')
      input.impact = text(data.impact, 120, '影响范围')
    }
    return rpc(action, openid, input, 'binhe_publish_notice')
  }
  const input = {}
  if (action === 'join') {
    input.codeHash = hash(text(data.code,16,'邀请码').toUpperCase())
    input.name = text(data.name,16,'昵称')
    input.phone = phone(data.phone)
  } else if (action === 'profile') {
    input.name = text(data.name,16,'昵称')
    input.phone = phone(data.phone)
    check(!input.phone || /^1\d{10}$/.test(input.phone), '请填写 11 位手机号')
  } else if (action === 'repair') {
    input.id = positiveId(data.id)
  }
  check(['join','profile','repair','repairs','session','home','notices','activities','workers'].includes(action), '未知操作')
  const value = await rpc(action, openid, input, action === 'home' ? 'binhe_activity' : 'binhe_community')
  switch (action) {
    case 'home': return { ...value, current: await formatOrder(value.current), activity: formatActivity(value.activity) }
    case 'activities': return value.map(formatActivity)
    case 'repairs': return { ...value, orders: await Promise.all(value.orders.map(order => formatOrder(order))) }
    case 'repair': return { ...value, order: await formatOrder(value.order, true) }
    default: return value
  }
}

async function runActivity(openid, action, data) {
  const input = {}
  if (action === 'groupMembership' || action === 'activityCreate') {
    input.category = data.category
    check(['badminton','chess','fitness'].includes(input.category), '请选择兴趣小组')
  }
  if (action === 'activityRsvp' || action === 'groupMembership') {
    check(typeof data.joined === 'boolean', '请选择是否参加')
    input.joined = data.joined
  }
  if (action === 'activityRsvp') {
    input.id = positiveId(data.id)
    check(input.id, '活动已不可用')
  }
  if (action === 'activityCreate') {
    input.title = text(data.title, 50, '活动名称')
    input.place = text(data.place, 60, '活动地点')
    input.capacity = Number(data.capacity)
    check(Number.isInteger(input.capacity) && input.capacity >= 1 && input.capacity <= 100, '总名额应为 1 至 100 的整数')
    input.requestId = text(data.requestId, 80, '操作编号')
    check(/^[a-z0-9-]+$/i.test(input.requestId), '操作编号无效')
    const local = data.date + 'T' + data.clock
    check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local), '请选择活动日期和时间')
    const startsAt = Date.parse(local + ':00+08:00')
    check(Number.isFinite(startsAt) && new Date(startsAt + 8 * 3600000).toISOString().slice(0,16) === local, '请选择有效的活动日期和时间')
    input.startsAt = new Date(startsAt).toISOString()
  }
  const result = await rpc(action, openid, input, 'binhe_activity')
  return action === 'activityBoard' ? { ...result, rows: result.rows.map(formatActivity) } : result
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
