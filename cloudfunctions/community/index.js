const cloud = require('wx-server-sdk')
const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

class UserError extends Error {}
class ServiceError extends Error {
  constructor(component, status) {
    super(component + ' request failed')
    this.component = component
    this.status = status
  }
}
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
  if (!response.ok) throw new ServiceError('database', response.status)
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
  if (!response.ok) throw new ServiceError('storage', response.status)
  return response
}
function photoObject(value, keyPrefix) {
  check(typeof value === 'string' && value.length <= 465000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value), '请重新选择照片')
  const bytes = Buffer.from(value, 'base64')
  check(bytes.length <= 340 * 1024, '照片超过大小限制')
  const jpg = bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))
  const png = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
  check(jpg || png, '请选择 JPG 或 PNG 照片')
  const extension = jpg ? 'jpg' : 'png'
  return { key: keyPrefix + '.' + extension, bytes, type: jpg ? 'image/jpeg' : 'image/png' }
}
async function uploadPhoto({ key, bytes, type }) {
  attachmentsAvailable()
  await storageRequest(`${storageUrl('')}/${key}`, bytes, type, { 'x-upsert': 'true' })
}
function attachmentsAvailable() {
  check(process.env.BINHE_ATTACHMENTS_PAUSED !== 'true', '图片上传暂不可用，可稍后重试或暂不附图')
}
function localDateTime(date, clock, label) {
  const local = date + 'T' + clock
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local), `请选择${label}的日期和时间`)
  const time = Date.parse(local + ':00+08:00')
  check(Number.isFinite(time) && new Date(time + 8 * 3600000).toISOString().slice(0,16) === local, `请选择有效的${label}日期和时间`)
  return time
}
function noticeTimeWindow(data) {
  const { startDate, endDate, startTime, endTime } = data
  if ([startDate, endDate, startTime, endTime].every(value => value === undefined)) {
    return text(data.timeWindow, 60, '检修时间')
  }
  const start = localDateTime(startDate, startTime, '检修开始')
  const end = localDateTime(endDate, endTime, '检修结束')
  check(end > start, '结束时间须晚于开始时间')
  const startLabel = `${startDate} ${startTime}`
  return startDate === endDate ? `${startLabel}–${endTime}` : `${startLabel} – ${endDate} ${endTime}`
}
async function signedPhoto(key, expiresIn = 180) {
  const response = await storageRequest(`${storageUrl('/sign')}/${key}`, JSON.stringify({ expiresIn }), 'application/json')
  const payload = await response.json()
  const data = payload.data || payload
  return photoUrl(data.signedURL || data.signedUrl)
}
function photoUrl(path) {
  if (!path) throw new Error('Missing signed URL')
  const base = new URL(storageUrl(''))
  const route = path.startsWith('/object/') ? '/v1/storages' + path : path
  const signed = new URL(route, base)
  if (signed.protocol !== 'https:') throw new Error('Invalid signed URL')
  return signed.href
}
const noticeDocumentTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
}
const noticeDocumentLimit = 2 * 1024 * 1024
function documentName(value) {
  const name = text(value, 120, '文件名')
  check(/\.(pdf|docx)$/i.test(name) && !/[/\\\x00-\x1f]/.test(name), '请选择 PDF 或 Word（.docx）文档')
  return name
}
function documentProof(...parts) {
  gateway()
  return createHmac('sha256', process.env.CLOUDBASE_APIKEY).update(JSON.stringify(parts)).digest('hex')
}
function verifiedDocument(openid, document) {
  const { key, proof } = document
  const name = documentName(document.name)
  check(typeof key === 'string' && /^notice-doc-[a-f0-9]{64}\.(pdf|docx)$/.test(key)
    && key.endsWith('.' + name.split('.').pop().toLowerCase())
    && typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof)
    && timingSafeEqual(Buffer.from(proof), Buffer.from(documentProof('notice-doc', openid, key, name))),
  '请重新选择通知文档')
  return { documentKey: key, documentName: name }
}
async function downloadNoticeDraft(key) {
  const url = await signedPhoto(key, 60)
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
  check(response.ok && response.body, '文档上传未完成，请重新选择')
  if (Number(response.headers.get('content-length')) > noticeDocumentLimit) {
    await response.body.cancel()
    throw new UserError('文档最大为 2 MB')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    check(size <= noticeDocumentLimit, '文档最大为 2 MB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function noticeDocumentDraft(openid, action, data) {
  await rpc('checkOffice', openid, {}, 'binhe_notice_documents')
  check(process.env.BINHE_ATTACHMENTS_PAUSED !== 'true', '文档上传暂不可用，请稍后重试')
  const id = neighborhoodRequest(data.id)
  const name = documentName(data.name)
  const extension = name.split('.').pop().toLowerCase()
  const key = 'notice-draft-' + documentProof('notice-draft', openid, id, name) + '.' + extension
  const type = noticeDocumentTypes[extension]
  if (action === 'noticeDocumentUpload') {
    const endpoint = `${storageUrl('/upload/sign')}/${key}`
    const response = await storageRequest(endpoint, '{}', 'application/json')
    const payload = await response.json()
    const signed = payload.data || payload
    const url = new URL(photoUrl(signed.url || signed.fullURL || endpoint))
    if (!url.searchParams.has('token') && signed.token) url.searchParams.set('token', signed.token)
    if (!url.searchParams.has('token')) throw new Error('Upload token missing')
    return { url: url.href, type }
  }
  const bytes = await downloadNoticeDraft(key)
  const { extractNoticeText } = require('./notice-document-text')
  let extracted
  try { extracted = await extractNoticeText(bytes, extension) }
  catch { throw new UserError('无法读取文档，请检查文件是否损坏、加密或格式不符') }
  const finalKey = 'notice-doc-' + hash(key + ':' + hash(bytes)) + '.' + extension
  await storageRequest(`${storageUrl('')}/${finalKey}`, bytes, type, { 'x-upsert': 'true' })
  // Clean up the temporary copy. The checked bytes are already saved under a separate key.
  try {
    const response = await fetch(`${storageUrl('')}/${key}`, {
      method: 'DELETE', headers: { authorization: 'Bearer ' + process.env.CLOUDBASE_APIKEY },
      signal: AbortSignal.timeout(1500)
    })
    await response.body?.cancel()
  } catch { /* Unused drafts are handled by storage maintenance. */ }
  return { text: extracted, document: { key: finalKey, name, proof: documentProof('notice-doc', openid, finalKey, name) } }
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
    const photo = photoObject(data.photo, hash(`${openid}:${requestId}:${fingerprint}`))
    await uploadPhoto(photo)
    input.photoKey = photo.key
  }
  return rpc(action, openid, input, action === 'assign' ? 'binhe_repair_assign' : 'binhe_community')
}

async function runResidentInvites(openid, action, data) {
  const method = 'binhe_resident_invites'
  if (action === 'inviteHousePicker') return rpc(action, openid, {}, 'binhe_house_picker')
  if (action === 'inviteHomes') {
    return rpc(action, openid, { query: text(data.query, 60, '楼栋或房号') }, method)
  }
  const requestId = neighborhoodRequest(data.requestId)
  const { uses, days } = data
  const homeId = positiveId(data.homeId)
  check(homeId && Number.isInteger(uses) && uses >= 1 && uses <= 10 && [1, 3, 7].includes(days), '请选择房屋、有效期和使用次数')
  gateway()
  // Derive the same unguessable code for a retry without saving plaintext in PostgreSQL.
  const code = createHmac('sha256', process.env.CLOUDBASE_APIKEY)
    .update(JSON.stringify(['resident-invite', openid, requestId]))
    .digest('hex').slice(0, 16).toUpperCase()
  const invite = await rpc(action, openid, { requestId, homeId, uses, days, codeHash: hash(code) }, method)
  return { ...invite, code }
}

async function run(identity, action, data) {
  const openid = identity.OPENID
  if (action === 'homeMessages') return rpc('list', openid, {}, 'binhe_home_messages')
  if (action === 'readHomeMessage') {
    const key = text(data.key, 80, '消息编号')
    return rpc('read', openid, { key }, 'binhe_home_messages')
  }
  if (['inviteHomes','inviteHousePicker','inviteIssue'].includes(action)) return runResidentInvites(openid, action, data)
  if (['feed','neighborhoodFeed','postPhotos','postPhotoUpload','postCreate','postPublish','commentCreate','postLike','report','moderationQueue','moderate','resolveReport','publishedPosts','hidePost'].includes(action)) {
    return runNeighborhood(openid, action, data)
  }
  if (['aidBoard','aidDetail','aidCreate','aidChange','aidContact'].includes(action)) return runAid(openid, action, data)
  if (['create','assign','start','result','confirm','reopen'].includes(action)) return change(openid, action, data)
  if (['activityBoard','groupMembership','activityRsvp','activityCreate'].includes(action)) {
    return runActivity(openid, action, data)
  }
  if (action === 'noticeDocumentUpload' || action === 'noticeDocumentRead') return noticeDocumentDraft(openid, action, data)
  if (action === 'noticePublish') {
    const kind = data.kind
    check(['maintenance','daily'].includes(kind), '请选择通知类型')
    const requestId = text(data.requestId, 80, '操作编号')
    check(/^[a-z0-9-]+$/i.test(requestId), '操作编号无效')
    const input = { kind, requestId, title: text(data.title, 50, '通知标题'), body: text(data.body, 500, '通知正文') }
    if (kind === 'maintenance') {
      input.timeWindow = noticeTimeWindow(data)
      input.impact = text(data.impact, 120, '影响范围')
    }
    if (data.expiryDate || data.expiryTime) {
      input.expiresAt = new Date(localDateTime(data.expiryDate, data.expiryTime, '下架')).toISOString()
    }
    if (data.document) {
      check(process.env.BINHE_ATTACHMENTS_PAUSED !== 'true', '文档发布暂不可用，请稍后重试')
      Object.assign(input, verifiedDocument(openid, data.document))
    }
    let photo
    if (data.photo) {
      check(typeof data.photo === 'string' && data.photo.length <= 465000, '请重新选择附件')
      photo = photoObject(data.photo, 'notice-' + hash(`${openid}:${requestId}:${hash(data.photo)}`))
      input.photoKey = photo.key
    }
    if (photo || input.documentKey) {
      const existing = await rpc(action, openid, { ...input, phase: 'prepare' }, 'binhe_notice_documents')
      if (existing !== null) return existing
      if (input.documentKey) {
        try {
          const url = await signedPhoto(input.documentKey, 60)
          const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(2500) })
          if (!response.ok) throw new ServiceError('storage', response.status)
        } catch (error) {
          if (error instanceof ServiceError && error.status === 404) throw new UserError('文档已不可用，请重新选择')
          throw error
        }
      }
      if (photo) await uploadPhoto(photo)
    }
    return rpc(action, openid, input, 'binhe_notice_documents')
  }
  if (action === 'notices') return rpc(action, openid, {}, 'binhe_notice_documents')
  if (action === 'noticeAttachment' || action === 'noticeDocument') {
    const id = positiveId(data.id)
    check(id, '这条通知的附件已不可用')
    const method = action === 'noticeDocument' ? 'binhe_notice_documents' : 'binhe_notice_content'
    const { key, expires_at: expiresAt } = await rpc(action, openid, { id }, method)
    const expiresIn = expiresAt ? Math.min(180, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)) : 180
    check(expiresIn > 0, '这条通知的附件已不可用')
    const url = await signedPhoto(key, expiresIn)
    return action === 'noticeDocument' ? { url, type: key.split('.').pop() } : url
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
  check(['join','profile','repair','repairs','session','home','activities','workers'].includes(action), '未知操作')
  const value = await rpc(action, openid, input, action === 'home' ? 'binhe_notice_content' : 'binhe_community')
  switch (action) {
    case 'home': {
      const includeMessages = data.includeMessages === true
      const [current, messages] = await Promise.all([
        formatOrder(value.current),
        includeMessages ? rpc('list', openid, {}, 'binhe_home_messages')
          : value.role === 'resident' ? rpc('postInbox', openid, {}, 'binhe_post_views') : []
      ])
      return { ...value, current, activity: formatActivity(value.activity), [includeMessages ? 'messages' : 'postMessages']: messages }
    }
    case 'activities': return value.map(formatActivity)
    case 'repairs': return { ...value, orders: await Promise.all(value.orders.map(order => formatOrder(order))) }
    case 'repair': return { ...value, order: await formatOrder(value.order, true) }
    default: return value
  }
}

function neighborhoodId(value) {
  const id = positiveId(value)
  check(id, '此内容已不可用')
  return id
}

function neighborhoodRequest(value) {
  const requestId = text(value, 80, '操作编号')
  check(/^[a-z0-9-]+$/i.test(requestId), '操作编号无效')
  return requestId
}

async function runNeighborhood(openid, action, data) {
  const call = (operation, input) => rpc(operation, openid, input, 'binhe_neighborhood')
  const posts = (operation, input) => rpc(operation, openid, input, 'binhe_post_options')
  if (action === 'feed') return attachPostPhotos(await call(action, {}), posts)
  if (action === 'neighborhoodFeed') return attachPostPhotos(await rpc('residentFeed', openid, {}, 'binhe_post_views'), posts)
  if (action === 'publishedPosts') return attachPostPhotos(await posts(action, { beforeId: positiveId(data.beforeId) }), posts)
  if (action === 'moderationQueue') {
    const { pending, reports } = await call(action, {})
    const queue = await attachPostPhotos([...pending, ...reports], posts)
    return { pending: queue.slice(0, pending.length), reports: queue.slice(pending.length) }
  }
  if (action === 'postPhotos') {
    const id = neighborhoodId(data.id)
    const assets = await posts('postAssets', { ids: [id] })
    const keys = assets[id]
    check(keys, '这条动态的照片不可查看')
    return Promise.all(keys.map(key => signedPhoto(key)))
  }
  if (action === 'postPhotoUpload') {
    const requestId = neighborhoodRequest(data.requestId)
    check(typeof data.photo === 'string' && data.photo.length <= 465000, '请重新选择照片')
    const slot = data.slot
    check(Number.isInteger(slot) && slot >= 0 && slot < 3, '最多选择三张图片')
    const photo = photoObject(data.photo, 'post-' + hash(JSON.stringify([openid,requestId,slot,hash(data.photo)])))
    await call('photoPermit', { requestId })
    await uploadPhoto(photo)
    await call('photoRegister', { requestId, photoKey: photo.key })
    return photo.key
  }
  if (['postCreate','postPublish','commentCreate'].includes(action)) {
    const post = action !== 'commentCreate'
    const input = { body: text(data.body, post ? 300 : 160, post ? '动态正文' : '评论'), requestId: neighborhoodRequest(data.requestId) }
    if (post) {
      const keys = data.photoKeys ?? []
      check(Array.isArray(keys) && keys.length <= 3 && keys.every(key => typeof key === 'string' && /^post-[a-f0-9]{64}\.(jpg|png)$/.test(key)), '请重新选择照片')
      if (keys.length) attachmentsAvailable()
      input.photoKeys = keys
    } else input.id = neighborhoodId(data.id)
    const payload = { ...input, fingerprint: hash(JSON.stringify(input)) }
    return action === 'postPublish' ? posts(action, payload) : call(action, payload)
  }
  const id = neighborhoodId(data.id)
  if (action === 'hidePost') return posts(action, { id, reason: text(data.reason, 160, '下架原因') })
  if (action === 'postLike') {
    check(typeof data.liked === 'boolean', '点赞请求无效')
    return call(action, { id, liked: data.liked })
  }
  if (action === 'report') return call(action, { id, reason: text(data.reason, 160, '举报原因') })
  if (action === 'moderate') {
    const { decision } = data
    check(['published','rejected'].includes(decision), '请选择审核结果')
    return call(action, { id, decision, reason: decision === 'rejected' ? text(data.reason,160,'驳回原因') : '' })
  }
  check(['kept','hidden'].includes(data.decision), '请选择处理结果')
  return call(action, { id, decision: data.decision })
}

async function attachPostPhotos(rows, rpcPost) {
  const ids = [...new Set(rows.filter(row => row.photoCount && row.status !== 'hidden').map(row => row.contentId || row.id))]
  if (!ids.length) return rows
  const assets = await rpcPost('postAssets', { ids })
  const keys = [...new Set(Object.values(assets).flat())]
  if (!keys.length) return rows
  const links = {}
  const requested = new Set(keys)
  try {
    const response = await storageRequest(storageUrl('/sign'), JSON.stringify({ paths: keys, expiresIn: 180 }), 'application/json')
    const payload = await response.json()
    const results = Array.isArray(payload) ? payload : payload.data
    if (Array.isArray(results)) {
      for (const { path, signedURL, fullSignedURL, error } of results) {
        if (requested.has(path) && !error && (signedURL || fullSignedURL)) links[path] = photoUrl(signedURL || fullSignedURL)
      }
    }
  } catch {
    console.warn('inline post photo signing unavailable')
  }
  return rows.map(row => ({
    ...row,
    photos: row.photoCount && row.status !== 'hidden' ? (assets[row.contentId || row.id] || []).map(key => links[key] || '') : []
  }))
}

async function runAid(openid, action, data) {
  const call = input => rpc(action, openid, input, 'binhe_mutual_aid')
  if (action === 'aidBoard') return call({ mine: data.mine === true })
  if (action === 'aidDetail' || action === 'aidContact') return call({ id: neighborhoodId(data.id) })
  const requestId = neighborhoodRequest(data.requestId)
  if (action === 'aidCreate') {
    const number = phone(data.phone)
    check(!number || (/^1\d{10}$/.test(number) && data.consent === true), '请填写有效手机号并同意向接单人共享')
    const input = { title: text(data.title,50,'求助标题'), body: text(data.body,300,'求助说明'), phone: number, consent: !!number }
    return call({ ...input, requestId, fingerprint: hash(JSON.stringify(input)) })
  }
  check(['take','giveup','helped','confirm','thank'].includes(data.verb), '请选择互助操作')
  const input = { id: neighborhoodId(data.id), verb: data.verb }
  return call({ ...input, requestId, fingerprint: hash(JSON.stringify(input)) })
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
    input.startsAt = new Date(localDateTime(data.date, data.clock, '活动')).toISOString()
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
    if (error instanceof UserError) return { ok: false, message: error.message }
    const reference = randomUUID().slice(0, 8)
    const orderId = ['repair', 'assign', 'start', 'result', 'confirm', 'reopen'].includes(event?.action)
      ? positiveId(event?.data?.id) : null
    console.error('community request failed', JSON.stringify({
      reference, component: error instanceof ServiceError ? error.component : 'cloud-function',
      status: error instanceof ServiceError ? error.status : undefined, orderId
    }))
    return { ok: false, message: '社区服务暂不可用，请稍后重试（' + reference + '）' }
  }
}
