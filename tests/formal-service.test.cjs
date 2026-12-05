const assert = require('node:assert/strict')
const { AsyncLocalStorage } = require('node:async_hooks')
const { createHash } = require('node:crypto')
const { readFileSync, readdirSync } = require('node:fs')
const path = require('node:path')
const { deflateRawSync } = require('node:zlib')
const { test } = require('node:test')
const { PGlite } = require('@electric-sql/pglite')

const directory = path.resolve(__dirname, '../database')
const source = readFileSync(path.resolve(__dirname, '../cloudfunctions/community/index.js'), 'utf8')
const photo = '/9j/AA=='
const testPhone = '13800000000'

async function fixture(t) {
  const db = new PGlite()
  const identities = new AsyncLocalStorage()
  const uploads = new Set()
  const documents = new Map()
  const config = { BINHE_APPID: 'wx-test', BINHE_ENV: 'test-env', BINHE_PHOTO_BUCKET: 'test-photos', CLOUDBASE_APIKEY: 'test-key' }
  t.after(() => db.close())
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;')
  const migrations = readdirSync(directory).filter(name => /^\d+.*\.sql$/.test(name)).sort()
  for (const name of migrations) await db.exec(readFileSync(path.join(directory, name), 'utf8'))
  await db.exec(readFileSync(path.join(directory, migrations.at(-1)), 'utf8'))
  await db.exec(`
    INSERT INTO binhe.homes(address) VALUES ('体验房屋 101'),('1幢1单元201室'),('3栋 2单元 301'),('3幢2单元302室');
    INSERT INTO binhe.accounts(openid,role,name,home_id) VALUES
      ('office','office','物业甲',NULL),('worker','worker','师傅甲',NULL),('worker2','worker','师傅乙',NULL),
      ('A','resident','居民甲',1),('B','resident','居民乙',1),('C','resident','居民丙',1);
  `)
  const allowlist = new Set(['binhe_community', 'binhe_notice_content', 'binhe_publish_notice', 'binhe_activity',
    'binhe_neighborhood', 'binhe_mutual_aid', 'binhe_resident_invites', 'binhe_repair_assign', 'binhe_house_picker', 'binhe_post_options',
    'binhe_post_views', 'binhe_home_messages', 'binhe_notice_documents'])
  const mockSdk = { init() {}, getWXContext: () => identities.getStore() }
  const cloudModule = { exports: {} }
  async function gateway(address, options) {
    const { pathname, hostname } = new URL(address)
    assert.equal(hostname, 'test-env.api.tcloudbasegateway.com')
    const key = pathname.split('/').at(-1)
    if (!options.method && pathname.startsWith('/v1/storages/object/sign/') && documents.has(key)) {
      return new Response(documents.get(key))
    }
    if (options.method === 'HEAD' && pathname.startsWith('/v1/storages/object/sign/')) {
      return new Response(null, { status: documents.has(key) ? 200 : 404 })
    }
    assert.equal(options.headers.authorization, 'Bearer test-key')
    if (pathname.startsWith('/v1/rdb/rest/rpc/')) {
      const method = pathname.split('/').at(-1)
      assert.ok(allowlist.has(method), method)
      const { operation, caller, input } = JSON.parse(options.body)
      try {
        const { rows } = await db.query(`SELECT public.${method}($1,$2,$3::jsonb) AS value`, [operation, caller, input])
        return Response.json(rows[0].value)
      } catch (error) {
        if (error.code === 'PT422') return Response.json({ code: error.code, message: error.message }, { status: 422 })
        throw error
      }
    }
    if (pathname.startsWith('/v1/storages/object/upload/sign/')) {
      return Response.json({ url: pathname.replace('/v1/storages', ''), token: 'upload-test' })
    }
    if (pathname === '/v1/storages/object/sign/test-photos') {
      const { paths, expiresIn } = JSON.parse(options.body)
      assert.equal(expiresIn, 180)
      return Response.json(paths.map(path => uploads.has(path)
        ? { path, signedURL: '/object/sign/test-photos/' + path + '?token=test' }
        : { path, error: 'missing' }))
    }
    if (pathname.startsWith('/v1/storages/object/sign/')) {
      if (!uploads.has(key) && !documents.has(key)) return Response.json({}, { status: 404 })
      const { expiresIn } = JSON.parse(options.body)
      assert.ok(expiresIn > 0 && expiresIn <= 180)
      return Response.json({ signedURL: '/object/sign/test-photos/' + key + '?token=test' })
    }
    assert.match(pathname, /^\/v1\/storages\/object\/test-photos\//)
    if (options.method === 'DELETE') {
      documents.delete(key)
      return Response.json({})
    }
    if (key.startsWith('notice-doc-')) {
      assert.match(options.headers['content-type'], /^(application\/pdf|application\/vnd\.openxmlformats-officedocument)/)
      documents.set(key, options.body)
      return Response.json({})
    }
    assert.equal(options.headers['content-type'], 'image/jpeg')
    uploads.add(key)
    return Response.json({})
  }
  const consoleStub = { error: (...args) => assert.fail(args.join(' ')) }
  const resolveModule = name => {
    if (name === 'wx-server-sdk') return mockSdk
    if (name.startsWith('./')) return require(path.resolve(__dirname, '../cloudfunctions/community', name))
    return require(name)
  }
  new Function('require', 'exports', 'process', 'fetch', 'console', source)(
    resolveModule, cloudModule.exports, { env: config }, gateway, consoleStub
  )
  const call = (openid, action, data = {}, appid = config.BINHE_APPID) =>
    identities.run({ OPENID: openid, APPID: appid }, () => cloudModule.exports.main({ action, data }))
  async function ok(...args) {
    const result = await call(...args)
    assert.equal(result.ok, true, result.message)
    return result.value
  }
  async function denied(...args) {
    const result = await call(...args)
    assert.equal(result.ok, false)
    return result.message
  }
  return { db, ok, denied, call, uploads, documents, config }
}

function wordDocument(value) {
  const filename = Buffer.from('word/document.xml')
  const xml = Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${value}</w:t></w:r></w:p></w:body></w:document>`)
  const bytes = deflateRawSync(xml)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(bytes.length, 18)
  local.writeUInt32LE(xml.length, 22)
  local.writeUInt16LE(filename.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50)
  central.writeUInt16LE(20, 6)
  local.copy(central, 8, 6, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + filename.length, 12)
  end.writeUInt32LE(local.length + filename.length + bytes.length, 16)
  return Buffer.concat([local, filename, bytes, central, filename, end])
}

function pdfDocument(value) {
  const hex = Buffer.from(value, 'utf16le').swap16().toString('hex')
  const stream = `BT /F1 12 Tf 20 100 Td <${hex}> Tj ET`
  const map = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapType 2 def\n'
    + '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n'
    + '1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nend\nend'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 8 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 7 0 R /DW 1000 >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-25 -254 1000 880] /Ascent 880 /Descent -120 /CapHeight 700 /ItalicAngle 0 /StemV 80 >>',
    `<< /Length ${map.length} >>\nstream\n${map}\nendstream`
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  const count = objects.length + 1
  return Buffer.from(pdf + `xref\n0 ${count}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`)
}

test('物业可读取 Word 和 PDF，一同发布图片和私有文档，重复提交和到期受控', async t => {
  const { db, ok, denied, documents } = await fixture(t)
  const content = '2026年12月8日 09:00–12:00，3幢、5幢暂停供水。'
  const input = { id: 'draft-1', name: '停水告知单.docx' }
  await denied('A', 'noticeDocumentUpload', input)
  await denied('A', 'noticeDocumentRead', input)
  async function read(file, bytes) {
    const { url } = await ok('office', 'noticeDocumentUpload', file)
    assert.equal(new URL(url).searchParams.get('token'), 'upload-test')
    const draftKey = new URL(url).pathname.split('/').at(-1)
    documents.set(draftKey, bytes)
    const value = await ok('office', 'noticeDocumentRead', file)
    assert.ok(!documents.has(draftKey))
    return value
  }
  const word = await read(input, wordDocument(content))
  assert.equal(word.text, content)
  const pdf = await read({ id: 'draft-2', name: '告知单.pdf' }, pdfDocument(content))
  assert.equal(pdf.text, content)
  const scan = await read({ id: 'draft-3', name: '扫描版.pdf' }, pdfDocument(''))
  assert.equal(scan.text, '')
  assert.match(scan.document.key, /\.pdf$/)
  const notice = { kind: 'daily', title: '停水公告', body: content, requestId: 'notice-document', photo, document: word.document }
  documents.delete(scan.document.key)
  assert.match(await denied('office', 'noticePublish', { ...notice, document: scan.document }), /重新选择/)
  await denied('office', 'noticePublish', { ...notice, document: { ...word.document, name: '改名.docx' } })
  const id = await ok('office', 'noticePublish', notice)
  assert.equal(await ok('office', 'noticePublish', notice), id)
  await denied('office', 'noticePublish', { ...notice, document: pdf.document })
  await denied('office', 'noticePublish', { ...notice, document: null })
  const [row] = await ok('A', 'notices')
  assert.equal(row.document_name, input.name)
  assert.equal(row.has_attachment, true)
  assert.equal(row.object_key, undefined)
  assert.equal((await ok('guest', 'notices'))[0].document_name, undefined)
  const file = await ok('A', 'noticeDocument', { id })
  assert.equal(file.type, 'docx')
  assert.match(file.url, /token=test/)
  await denied('guest', 'noticeDocument', { id })
  await db.query("UPDATE binhe.notices SET expires_at=now()-interval '1 minute' WHERE id=$1", [id])
  await denied('A', 'noticeDocument', { id })
})

test('物业发放邀请码，同户不同账号各自绑定，管理员可撤销员工权限', async t => {
  const { db, ok, denied } = await fixture(t)
  await denied('visitor', 'session', {}, 'wrong-app')
  await denied('A', 'inviteHomes', { query: '101' })
  await denied('A', 'inviteHousePicker')
  assert.deepEqual(await ok('office', 'inviteHousePicker'), [
    { id: 2, building: 1, unit: 1, room: '201' },
    { id: 3, building: 3, unit: 2, room: '301' },
    { id: 4, building: 3, unit: 2, room: '302' }
  ])
  const [room] = await ok('office', 'inviteHomes', { query: '101' })
  assert.equal(room.address, '体验房屋 101')
  const input = { homeId: room.id, uses: 2, days: 3, requestId: 'home-101-test' }
  const invite = await ok('office', 'inviteIssue', input)
  assert.match(invite.code, /^[0-9A-F]{16}$/)
  assert.deepEqual(await ok('office', 'inviteIssue', input), invite)
  await denied('office', 'inviteIssue', { ...input, uses: 3 })
  const joined = await ok('guest-a', 'join', { name: '住户甲', code: invite.code.toLowerCase() })
  assert.deepEqual(await ok('guest-a', 'join', { name: '住户甲', code: invite.code }), joined)
  await ok('guest-b', 'join', { name: '住户乙', code: invite.code })
  assert.equal((await ok('guest-b', 'session')).address, room.address)
  await denied('guest-c', 'join', { name: '住户丙', code: invite.code })
  const inviteRows = await db.query('SELECT code_hash,uses_left,initial_uses FROM binhe.invites WHERE request_id=$1', [input.requestId])
  assert.equal(inviteRows.rows.length, 1)
  assert.match(inviteRows.rows[0].code_hash, /^[0-9a-f]{64}$/)
  assert.equal(inviteRows.rows[0].uses_left, 0)
  assert.equal(inviteRows.rows[0].initial_uses, 2)

  const admin = (operation, input) => db.query('SELECT binhe.administer_staff($1,$2::jsonb)', [operation, input])
  const workerCode = 'ABCDEF1234567890'
  const revokedCode = 'ABCDEF1234567891'
  const digest = code => createHash('sha256').update(code).digest('hex')
  const expiresAt = new Date(Date.now() + 600000).toISOString()
  await admin('staffInvite', { role: 'worker', codeHash: digest(workerCode), expiresAt })
  await ok('new-worker', 'join', { name: '体验维修', code: workerCode })
  assert.equal((await ok('new-worker', 'session')).role, 'worker')
  await denied('other-worker', 'join', { name: '另一体验维修', code: workerCode })
  await admin('staffInvite', { role: 'office', codeHash: digest(revokedCode), expiresAt })
  await admin('revokeStaffInvite', { codeHash: digest(revokedCode) })
  await denied('new-office', 'join', { name: '体验物业', code: revokedCode })

  const workerId = (await ok('office', 'workers')).find(worker => worker.name === '师傅甲').id
  const id = await ok('A', 'create', { place: '入口', body: '灯坏', requestId: 'suspension-order' })
  await ok('office', 'assign', { id, workerId, requestId: 'suspension-assign' })
  await ok('worker', 'start', { id, requestId: 'suspension-start' })
  await admin('setStaffActive', { id: workerId, active: false, reason: '人员变更测试' })
  await denied('worker', 'result', { id, outcome: 'fixed', body: '换灯', requestId: 'suspension-result' })
  assert.equal((await ok('office', 'workers')).some(worker => worker.id === workerId), false)
  const order = (await ok('A', 'repair', { id })).order
  assert.equal(order.state, 'waiting')
  assert.equal(order.steps.at(-1).text, '原维修人员已停用，工单退回物业')
  await denied('office', 'assign', { id, workerId, requestId: 'suspension-reassign' })
  const permissions = await db.query(`SELECT
    has_function_privilege('anon','public.binhe_resident_invites(text,text,jsonb)','execute') AS anon_issue,
    has_function_privilege('authenticated','public.binhe_resident_invites(text,text,jsonb)','execute') AS auth_issue,
    has_function_privilege('service_role','binhe.administer_staff(text,jsonb)','execute') AS service_admin`)
  assert.deepEqual(permissions.rows[0], { anon_issue: false, auth_issue: false, service_admin: false })
})

test('跨角色工单、照片与两条退回路由保留同一条工单', async t => {
  const { ok, denied, uploads, config } = await fixture(t)
  const payload = { place: '公共入口', body: '灯坏', photo, requestId: 'repair-one' }
  config.BINHE_ATTACHMENTS_PAUSED = 'true'
  await denied('A', 'create', payload)
  assert.equal(uploads.size, 0)
  config.BINHE_ATTACHMENTS_PAUSED = 'false'
  const id = await ok('A', 'create', payload)
  assert.equal(await ok('A', 'create', payload), id)
  assert.equal(uploads.size, 1)
  await denied('B', 'repair', { id })
  await denied('worker', 'repair', { id })
  const workerId = (await ok('office', 'workers')).find(worker => worker.name === '师傅甲').id
  const change = (who, action, key, data = {}) => ok(who, action, { id, requestId: key, ...data })
  for (const round of [1, 2, 3]) {
    await change('office', 'assign', 'assign-' + round, { workerId })
    await change('office', 'assign', 'assign-' + round, { workerId })
    assert.match((await ok('worker', 'repair', { id })).order.photos[0], /token=test/)
    await change('worker', 'start', 'start-' + round)
    await change('worker', 'start', 'start-' + round)
    const result = { outcome: round === 1 ? 'unfixed' : 'fixed', body: '维修记录 ' + round, photo }
    await change('worker', 'result', 'result-' + round, result)
    await change('worker', 'result', 'result-' + round, result)
    if (round === 2) await change('A', 'reopen', 'reopen')
    if (round < 3) assert.equal((await ok('office', 'repair', { id })).order.state, 'waiting')
  }
  await change('A', 'confirm', 'confirm')
  await change('A', 'confirm', 'confirm')
  const { order } = await ok('A', 'repair', { id })
  assert.equal(order.state, 'closed')
  assert.equal(order.steps.length, 12)
  assert.equal(order.steps.flatMap(step => step.photos).length, 4)
  assert.equal((await ok('B', 'repairs')).orders.length, 0)
})

test('活动名额不会重复占用，取消后另一居民能报名', async t => {
  const { db, ok, denied } = await fixture(t)
  const startsAt = new Date(Date.now() + 3 * 86400000 + 8 * 3600000).toISOString()
  const input = { title: '体验名额', place: '体验活动室', category: 'chess', date: startsAt.slice(0, 10),
    clock: startsAt.slice(11, 16), capacity: 2, requestId: 'event-one' }
  await ok('A', 'groupMembership', { category: 'chess', joined: true })
  const id = await ok('A', 'activityCreate', input)
  assert.equal(await ok('A', 'activityCreate', input), id)
  const before = (await ok('guest', 'activityBoard')).rows[0]
  assert.equal(before.remaining, 1)
  await denied('guest', 'activityRsvp', { id, joined: true })
  await ok('B', 'activityRsvp', { id, joined: true })
  await ok('B', 'activityRsvp', { id, joined: true })
  assert.equal((await ok('B', 'activityBoard')).rows[0].signedUp, true)
  assert.equal((await ok('C', 'activityBoard')).rows[0].signedUp, false)
  await denied('C', 'activityRsvp', { id, joined: true })
  await ok('B', 'activityRsvp', { id, joined: false })
  await ok('C', 'activityRsvp', { id, joined: true })
  assert.equal((await ok('C', 'activityBoard')).rows[0].remaining, 0)
  await db.query("UPDATE binhe.activities SET starts_at = now() - interval '1 minute' WHERE id = $1", [id])
  assert.deepEqual((await ok('C', 'activityBoard')).rows, [])
})

test('物业通知滚轮、附件和下架保留既有通知读取', async t => {
  const { db, ok, denied } = await fixture(t)
  await db.exec("INSERT INTO binhe.notices(title,body,published_at) VALUES ('原通知','原内容',now()-interval '1 day')");
  const localTime = new Date(Date.now() + 8 * 3600000 + 3600000).toISOString()
  const notice = {
    kind: 'maintenance', title: '体验通知', body: '检修说明', impact: '测试楼栋', photo, requestId: 'notice-one',
    startDate: '2026-12-03', startTime: '12:00', endDate: '2026-12-03', endTime: '13:00',
    expiryDate: localTime.slice(0, 10), expiryTime: localTime.slice(11, 16)
  }
  await denied('A', 'noticePublish', notice)
  await denied('office', 'noticePublish', { ...notice, endTime: '11:00' })
  const id = await ok('office', 'noticePublish', notice)
  assert.equal(await ok('office', 'noticePublish', notice), id)
  assert.equal((await ok('A', 'home')).latest.time_window, '2026-12-03 12:00–13:00')
  assert.match(await ok('A', 'noticeAttachment', { id }), /token=test/)
  await denied('guest', 'noticeAttachment', { id })
  await db.query("UPDATE binhe.notices SET expires_at=now()-interval '1 minute' WHERE id=$1", [id])
  assert.equal((await ok('A', 'home')).latest.title, '原通知')
  assert.deepEqual((await ok('A', 'notices')).map(item => item.title), ['原通知'])
  await denied('A', 'noticeAttachment', { id })
})

test('动态即时发布和行内签名、物业主动下架、独立评论审核', async t => {
  const { ok, denied } = await fixture(t)
  const requestId = 'post-one'
  const key = await ok('A', 'postPhotoUpload', { requestId, slot: 0, photo })
  const payload = { body: '体验动态', requestId, photoKeys: [key] }
  await denied('B', 'postPublish', payload)
  await denied('office', 'postPublish', { ...payload, photoKeys: [] })
  const id = await ok('A', 'postPublish', payload)
  assert.equal(await ok('A', 'postPublish', payload), id)
  assert.equal((await ok('A', 'feed'))[0].status, 'published')
  assert.equal((await ok('B', 'feed'))[0].id, id)
  assert.match((await ok('B', 'feed'))[0].photos[0], /token=test/)
  assert.match((await ok('B', 'neighborhoodFeed'))[0].photos[0], /token=test/)
  assert.match((await ok('office', 'publishedPosts'))[0].photos[0], /token=test/)
  assert.deepEqual((await ok('office', 'moderationQueue')).pending, [])
  await denied('B', 'moderate', { id, decision: 'published' })
  await denied('B', 'hidePost', { id, reason: '测试' })
  await denied('B', 'publishedPosts')
  await ok('B', 'postLike', { id, liked: true })
  await ok('B', 'postLike', { id, liked: true })
  assert.equal((await ok('A', 'feed'))[0].likesCount, 1)
  const reply = await ok('B', 'commentCreate', { id, body: '体验评论', requestId: 'reply-one' })
  assert.equal((await ok('A', 'feed'))[0].comments.length, 0)
  await ok('office', 'moderate', { id: reply, decision: 'published' })
  assert.equal((await ok('A', 'feed'))[0].comments[0].body, '体验评论')
  await ok('B', 'report', { id, reason: '体验举报' })
  const moderation = await ok('office', 'moderationQueue')
  assert.match(moderation.reports[0].photos[0], /token=test/)
  await ok('office', 'hidePost', { id, reason: '测试下架' })
  await ok('office', 'hidePost', { id, reason: '测试重试' })
  assert.deepEqual(await ok('B', 'feed'), [])
  await denied('B', 'postPhotos', { id })
  await denied('A', 'postPhotos', { id })
  assert.equal((await ok('A', 'feed'))[0].status, 'hidden')
  assert.equal((await ok('A', 'feed'))[0].reason, '测试下架')
  assert.deepEqual(await ok('A', 'neighborhoodFeed'), [])
  assert.deepEqual(await ok('B', 'neighborhoodFeed'), [])
  const { postMessages } = await ok('A', 'home')
  assert.deepEqual(postMessages.map(({ id, reason, excerpt }) => ({ id, reason, excerpt })),
    [{ id, reason: '测试下架', excerpt: '体验动态' }])
  assert.ok(postMessages[0].time)
  assert.equal(Object.hasOwn(postMessages[0], 'photos'), false)
  assert.deepEqual((await ok('B', 'home')).postMessages, [])
  assert.deepEqual((await ok('office', 'home')).postMessages, [])
  assert.deepEqual((await ok('office', 'moderationQueue')).reports, [])
  assert.deepEqual(await ok('office', 'publishedPosts'), [])
  assert.equal(await ok('A', 'postPublish', payload), id)
  assert.equal((await ok('A', 'feed'))[0].status, 'hidden')
  const unreported = await ok('A', 'postPublish', { body: '无举报测试动态', requestId: 'post-two' })
  await ok('office', 'hidePost', { id: unreported, reason: '物业可直接下架' })
  assert.deepEqual(await ok('B', 'feed'), [])
  const reported = await ok('A', 'postPublish', { body: '居民举报后下架', requestId: 'reported-post' })
  await ok('B', 'report', { id: reported, reason: '体验举报' })
  const [ticket] = (await ok('office', 'moderationQueue')).reports
  await ok('office', 'resolveReport', { id: ticket.id, decision: 'hidden' })
  assert.equal((await ok('A', 'home')).postMessages[0].id, reported)
  assert.deepEqual(await ok('A', 'neighborhoodFeed'), [])
  const legacy = await ok('A', 'postCreate', { body: '旧版待审核动态', requestId: 'old-post' })
  assert.equal((await ok('office', 'moderationQueue')).pending[0].id, legacy)
  assert.deepEqual(await ok('B', 'feed'), [])
  assert.equal((await ok('A', 'neighborhoodFeed'))[0].status, 'pending')
})

test('互助仅有一位接单人，号码按同意和当前接单状态授权', async t => {
  const { ok, denied, call } = await fixture(t)
  const input = { title: '体验求助', body: '测试流程', phone: testPhone, requestId: 'aid-one' }
  await denied('A', 'aidCreate', input)
  const id = await ok('A', 'aidCreate', { ...input, consent: true })
  assert.equal(await ok('A', 'aidCreate', { ...input, consent: true }), id)
  assert.equal((await ok('B', 'aidDetail', { id })).status, 'published')
  assert.equal((await ok('B', 'aidBoard')).filter(item => item.id === id).length, 1)
  assert.deepEqual((await ok('office', 'moderationQueue')).pending, [])
  await denied('worker', 'aidCreate', { ...input, consent: true })
  await denied('visitor', 'aidCreate', { ...input, consent: true })
  assert.equal(JSON.stringify(await ok('B', 'aidBoard')).includes(testPhone), false)
  await denied('B', 'aidContact', { id })
  const attempt = who => call(who, 'aidChange', { id, verb: 'take', requestId: 'take-' + who })
  const outcomes = await Promise.all([attempt('B'), attempt('C')])
  assert.equal(outcomes.filter(outcome => outcome.ok).length, 1)
  assert.match(outcomes.find(outcome => !outcome.ok).message, /已被其他人接单/)
  const [winner, other] = outcomes[0].ok ? ['B', 'C'] : ['C', 'B']
  assert.equal(await ok(winner, 'aidContact', { id }), testPhone)
  await denied(other, 'aidContact', { id })
  await denied('office', 'aidContact', { id })
  const change = (who, verb) => ok(who, 'aidChange', { id, verb, requestId: verb + '-' + who })
  await change(winner, 'giveup')
  await denied(winner, 'aidContact', { id })
  await change(other, 'take')
  await change(other, 'helped')
  assert.equal(await ok(other, 'aidContact', { id }), testPhone)
  await change('A', 'confirm')
  await denied(other, 'aidContact', { id })
  await change('A', 'thank')
  assert.equal((await ok(other, 'aidDetail', { id })).thanked, true)
  await ok('B', 'report', { id, reason: '测试举报入口' })
  const [report] = (await ok('office', 'moderationQueue')).reports
  assert.equal(report.contentId, id)
})

test('物业可以参与互助，个人操作仍按发布者和接单人授权', async t => {
  const { db, ok, denied } = await fixture(t)
  const id = await ok('A', 'aidCreate', {
    title: '居民求助', body: '物业协助测试', phone: testPhone, consent: true, requestId: 'resident-aid'
  })
  await denied('worker', 'aidBoard')
  await denied('visitor', 'aidBoard')
  await denied('office', 'aidContact', { id })
  assert.equal((await ok('office', 'aidBoard'))[0].id, id)
  await ok('office', 'aidChange', { id, verb: 'take', requestId: 'office-take' })
  const inbox = async who => (await ok(who, 'home', { includeMessages: true })).messages
  const [acceptance] = await inbox('office')
  assert.equal(acceptance.kind, 'aidAccepted')
  assert.equal(acceptance.aidId, id)
  assert.equal(acceptance.unread, true)
  const [taken] = await inbox('A')
  assert.equal(taken.kind, 'aidTaken')
  assert.deepEqual(await inbox('B'), [])
  assert.equal((await ok('office', 'aidBoard', { mine: true }))[0].helper, true)
  assert.equal(await ok('office', 'aidContact', { id }), testPhone)
  await ok('office', 'aidChange', { id, verb: 'giveup', requestId: 'office-giveup' })
  await ok('A', 'readHomeMessage', { key: taken.key })
  const [reopened] = await inbox('A')
  assert.equal(reopened.kind, 'aidReopened')
  assert.equal(reopened.unread, true)
  const previous = (await ok('office', 'aidBoard', { mine: true }))[0]
  assert.equal(previous.state, 'open')
  assert.equal(previous.helper, false)
  assert.equal(previous.participated, true)
  await denied('office', 'aidContact', { id })
  await ok('office', 'aidChange', { id, verb: 'take', requestId: 'office-take-again' })
  await ok('office', 'aidChange', { id, verb: 'helped', requestId: 'office-helped' })
  await denied('office', 'aidChange', { id, verb: 'confirm', requestId: 'office-confirm' })
  await ok('A', 'aidChange', { id, verb: 'confirm', requestId: 'resident-confirm' })
  await denied('office', 'aidContact', { id })
  const residentMessages = await inbox('A')
  assert.deepEqual(residentMessages.map(item => item.kind), ['aidConfirmed'])
  assert.deepEqual((await ok('A', 'homeMessages')).map(item => item.key), [residentMessages[0].key])
  const [completion] = await inbox('office')
  assert.equal(completion.kind, 'aidCompleted')
  assert.equal(completion.aidId, id)
  assert.equal(completion.unread, true)
  assert.equal(JSON.stringify(residentMessages).includes(testPhone), false)
  assert.deepEqual(await inbox('B'), [])
  await denied('B', 'readHomeMessage', { key: completion.key })
  await ok('office', 'readHomeMessage', { key: completion.key })
  await ok('office', 'readHomeMessage', { key: completion.key })
  assert.equal((await inbox('office'))[0].unread, false)
  assert.equal((await inbox('A'))[0].unread, true)
  await ok('A', 'readHomeMessage', { key: residentMessages[0].key })
  assert.equal((await inbox('A'))[0].unread, false)
  const postId = await ok('A', 'postPublish', { body: '首页下架提醒', requestId: 'inbox-post' })
  await ok('office', 'hidePost', { id: postId, reason: '测试下架原因' })
  const [removed] = await inbox('A')
  assert.equal(removed.kind, 'postHidden')
  assert.equal(removed.reason, '测试下架原因')
  assert.equal(removed.unread, true)
  assert.equal((await inbox('office')).some(item => item.kind === 'postHidden'), false)
  assert.deepEqual((await inbox('A')).map(item => item.kind), ['postHidden', 'aidConfirmed'])

  const otherId = await ok('A', 'aidCreate', {
    title: '居民求助', body: '另一条同名求助', requestId: 'resident-aid-other'
  })
  await ok('B', 'aidChange', { id: otherId, verb: 'take', requestId: 'take-other-aid' })
  assert.deepEqual((await inbox('A')).filter(item => item.aidId).map(item => item.aidId), [otherId, id])


  const officePost = await ok('office', 'aidCreate', {
    title: '物业求助', body: '物业发布测试', requestId: 'office-aid'
  })
  assert.equal((await ok('office', 'aidDetail', { id: officePost })).status, 'pending')
  assert.equal(await ok('A', 'aidDetail', { id: officePost }), null)
  assert.match(await denied('office', 'moderate', { id: officePost, decision: 'published' }), /其他物业审核/)
  await db.query("INSERT INTO binhe.accounts(openid,role,name) VALUES ('office2','office','物业乙')")
  await ok('office2', 'moderate', { id: officePost, decision: 'published' })
  await denied('office', 'aidChange', { id: officePost, verb: 'take', requestId: 'self-take' })
  await ok('B', 'aidChange', { id: officePost, verb: 'take', requestId: 'resident-take' })
  assert.equal((await ok('B', 'aidDetail', { id: officePost })).helper, true)
  assert.equal((await inbox('B'))[0].kind, 'aidAccepted')
  assert.equal((await inbox('office'))[0].kind, 'aidTaken')
})
