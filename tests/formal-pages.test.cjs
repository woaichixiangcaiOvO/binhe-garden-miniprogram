const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const manifest = require('../miniprogram/app.json')
const root = path.resolve(__dirname, '../miniprogram')

function page(route) {
  const file = require.resolve(path.join(root, route + '.js'))
  let definition
  global.Page = candidate => { definition = candidate }
  delete require.cache[file]
  require(file)
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch) {
      for (const [key, value] of Object.entries(patch)) {
        const segments = key.split('.')
        const property = segments.pop()
        const target = segments.reduce((object, segment) => object[segment], this.data)
        target[property] = structuredClone(value)
      }
    }
  }
}

function fixture(t, handle) {
  const callHistory = []
  const actions = []
  const original = global.wx
  t.after(() => { global.wx = original })
  global.wx = {
    cloud: {
      init() {},
      async callFunction({ name, data }) {
        assert.equal(name, 'community')
        callHistory.push(structuredClone(data))
        return { result: { ok: true, value: await handle(data.action, data.data) } }
      }
    },
    getStorageSync() { return false },
    getFileSystemManager() { return { statSync: () => ({ size: 4 }), readFileSync: () => '/9j/AA==' } },
    setNavigationBarTitle() {},
    hideKeyboard() {},
    showToast({ title }) { actions.push(['toast', title]) },
    navigateBack() { actions.push(['back']) },
    navigateTo({ url }) { actions.push(['push', url]) },
    redirectTo({ url }) { actions.push(['redirect', url]) },
    showModal(options) { actions.push(['modal', options]) },
    setClipboardData({ data }) { actions.push(['copy', data]) }
  }
  return { callHistory, actions }
}

const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })

test('物业通知从正文或附件识别信息，保留手填内容并可打开已发布文档', async t => {
  const document = { name: '停水告知单.pdf', key: 'document-key', proof: 'proof' }
  const text = '2026年12月8日晚11点至次日凌晨1点。影响范围：1幢'
  const { callHistory } = fixture(t, action => {
    if (action === 'session') return { role: 'office' }
    if (action === 'noticeDocumentUpload') return { url: 'https://example.test/upload', type: 'application/pdf' }
    if (action === 'noticeDocumentRead') return { document, text }
    if (action === 'noticeDocument') return { url: 'https://example.test/download', type: 'pdf' }
    assert.equal(action, 'noticePublish')
    return 5
  })
  const bytes = new ArrayBuffer(4)
  global.wx.getFileSystemManager = () => ({ readFileSync: () => bytes })
  global.wx.chooseMessageFile = ({ success }) => success({ tempFiles: [{ path: 'tmp.pdf', name: document.name, size: 4 }] })
  global.wx.request = ({ url, method, data, success }) => {
    assert.equal(url, 'https://example.test/upload')
    assert.equal(method, 'PUT')
    assert.equal(data, bytes)
    success({ statusCode: 200 })
  }
  const form = page('pages/form/index')
  await form.onLoad({ kind: 'notice' })
  form.input(event({ key: 'body' }, '2026年12月8日 09:00–12:00，3幢、5幢暂停供水。'))
  assert.equal(form.data.fields.endTime, '12:00')
  assert.equal(form.data.fields.impact, '3幢、5幢')
  form.input(event({ key: 'body' }, '晚间有检修，具体时间待定。'))
  assert.equal(form.data.fields.endTime, '')
  form.input(event({ key: 'impact' }, '手填范围'))
  await form.addNoticeDocument()
  assert.equal(form.data.fields.body, '晚间有检修，具体时间待定。')
  assert.equal(form.data.fields.endDate, '2026-12-09')
  assert.equal(form.data.fields.endTime, '01:00')
  assert.equal(form.data.fields.impact, '手填范围')
  form.removeNoticeDocument()
  assert.equal(form.data.fields.endDate, '')
  assert.equal(form.data.fields.impact, '手填范围')
  form.input(event({ key: 'body' }, ''))
  await form.addNoticeDocument()
  assert.equal(form.data.fields.body, text)
  form.input(event({ key: 'title' }, '停水公告'))
  await form.save()
  assert.deepEqual(callHistory.at(-1).data.document, document)
  assert.equal(callHistory.at(-1).data.impact, '手填范围')

  const opened = []
  global.wx.downloadFile = ({ url, success }) => {
    assert.equal(url, 'https://example.test/download')
    success({ statusCode: 200, tempFilePath: 'downloaded.pdf' })
  }
  global.wx.openDocument = ({ filePath, fileType, success }) => {
    opened.push([filePath, fileType])
    success()
  }
  await page('pages/notices/index').previewDocument(event({ id: 5 }))
  assert.deepEqual(opened, [['downloaded.pdf', 'pdf']])
})

test('编辑资料保留绑定住址，要求昵称并允许清空联系电话', async t => {
  const address = '3幢2单元301室'
  const { callHistory, actions } = fixture(t, action => {
    if (action === 'session') return { role: 'resident', name: '小林', phone: '13800000000', address }
    assert.equal(action, 'profile')
    return { id: 7 }
  })
  const form = page('pages/form/index')
  await form.onLoad({ kind: 'profile' })
  assert.equal(form.data.address, address)
  assert.equal(form.data.fields.phone, '13800000000')
  form.input(event({ key: 'address' }, '其他住址'))
  form.input(event({ key: 'name' }, '  '))
  await form.save()
  assert.equal(callHistory.length, 1)
  assert.deepEqual(actions.at(-1), ['toast', '请输入昵称'])

  form.input(event({ key: 'name' }, '邻居小林'))
  form.input(event({ key: 'phone' }, ''))
  await form.save()
  const { action, data } = callHistory.at(-1)
  assert.equal(action, 'profile')
  assert.equal(data.name, '邻居小林')
  assert.equal(data.phone, '')
  assert.equal('address' in data, false)
  assert.equal(form.data.address, address)
  assert.deepEqual(actions.slice(-2), [['toast', '资料已保存'], ['back']])
})

test('住户发布求助和物业提交审核复用电话授权与原入口', async t => {
  let role = 'resident'
  const { callHistory, actions } = fixture(t, action => {
    if (action === 'session') return { role }
    assert.equal(action, 'aidCreate')
    return 11
  })
  for (const [account, published] of [['resident', true], ['office', false]]) {
    role = account
    const form = page('pages/form/index')
    await form.onLoad({ kind: 'task' })
    assert.equal(form.data.residentTask, published)
    form.input(event({ key: 'title' }, '帮忙取包裹'))
    form.input(event({ key: 'body' }, '请到小区快递站取件'))
    form.input(event({ key: 'phone' }, '13800000000'))
    await form.save()
    assert.deepEqual(actions.at(-1), ['toast', '请填写有效手机号并同意共享'])
    form.shareTaskPhone(event({}, true))
    await form.save()
    assert.equal(callHistory.at(-1).action, 'aidCreate')
    assert.equal(callHistory.at(-1).data.consent, true)
    assert.deepEqual(actions.slice(-2), [
      ['toast', published ? '求助已发布' : '求助已提交审核'],
      ['redirect', '/pages/aid/index?id=11']
    ])
  }
})

test('发起活动实时显示其他住户名额，提交仍发送总名额', async t => {
  const { callHistory, actions } = fixture(t, action => {
    if (action === 'session') return { role: 'resident' }
    assert.equal(action, 'activityCreate')
    return 21
  })
  const form = page('pages/form/index')
  await form.onLoad({ kind: 'event', category: 'badminton' })
  assert.equal(form.data.group.id, 'badminton')
  assert.equal(form.data.availableSlots, null)
  form.pickGroup(event({ id: 'chess' }))
  assert.equal(form.data.group.id, 'chess')

  for (const [capacity, slots] of [['8', 7], ['1', 0], ['100', 99], ['101', null], ['0', null], ['', null]]) {
    form.input(event({ key: 'capacity' }, capacity))
    assert.equal(form.data.availableSlots, slots)
  }
  form.pickPlace(event({}, '3'))
  form.input(event({ key: 'title' }, '邻里象棋交流'))
  form.input(event({ key: 'customPlace' }, ' 文化长廊 '))
  form.input(event({ key: 'date' }, '2099-12-12'))
  form.input(event({ key: 'clock' }, '09:30'))
  await form.save()
  assert.deepEqual(actions.at(-1), ['toast', '总名额应为 1 至 100 的整数'])
  assert.equal(callHistory.length, 1)

  form.input(event({ key: 'capacity' }, '8'))
  await form.save()
  const { action, data } = callHistory.at(-1)
  assert.equal(action, 'activityCreate')
  assert.equal(data.category, 'chess')
  assert.equal(data.place, '文化长廊')
  assert.equal(data.capacity, 8)
  assert.equal('availableSlots' in data, false)
  assert.deepEqual(actions.at(-1), ['back'])
})

test('报修或带图回填在收不到响应后用原请求恢复', async t => {
  const attempts = { create: 0, result: 0 }
  const { callHistory, actions } = fixture(t, action => {
    if (++attempts[action] === 1) throw new Error('network connection lost')
    return 23
  })
  for (const [kind, action, fields, destination] of [
    ['repair', 'create', { place: '公共楼道', customPlace: '一楼入口', issue: '公共照明不亮' }, ['redirect', '/pages/repair-detail/index?id=23']],
    ['result', 'result', { outcome: 'fixed', body: '已更换灯泡' }, ['back']]
  ]) {
    const form = page('pages/form/index')
    form.setData({ kind, fields, order: { id: 23 }, photos: ['photo.jpg'], valid: true, loading: false })
    await form.save()
    assert.equal(form.data.retrySubmission, true)
    assert.equal(form.data.submitting, false)
    await form.save()
    assert.equal(attempts[action], 1)
    await Promise.all([form.retryPending(), form.retryPending()])
    const submissions = callHistory.filter(request => request.action === action)
    assert.equal(submissions.length, 2)
    assert.equal(submissions[0].data.photo, '/9j/AA==')
    assert.deepEqual(submissions[0].data, submissions[1].data)
    assert.equal(form.data.retrySubmission, false)
    assert.deepEqual(actions.at(-1), destination)
  }
})

test('派单响应丢失后重复原操作，避免换人和重复派单', async t => {
  let attempts = 0
  const { callHistory } = fixture(t, action => {
    if (action === 'repair') return { role: 'office', order: { id: 23, state: 'assigned', place: '公共楼道', steps: [] } }
    assert.equal(action, 'assign')
    if (++attempts === 1) throw new Error('request timeout')
    return 23
  })
  const detail = page('pages/repair-detail/index')
  detail.onLoad({ id: 23 })
  await detail.update('assign', 7)
  assert.equal(detail.data.retryAction, true)
  await detail.update('assign', 8)
  await Promise.all([detail.retryPending(), detail.retryPending()])
  const requests = callHistory.filter(entry => entry.action === 'assign')
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0].data, requests[1].data)
  assert.equal(requests[1].data.workerId, 7)
  assert.equal(detail.data.retryAction, false)
  assert.equal(detail.data.order.state, 'assigned')
})

test('住户待确认工单置顶，物业和维修人员沿用原筛选', async t => {
  let role = 'resident'
  const orders = ['working', 'repaired', 'waiting', 'closed', 'repaired'].map((state, index) => ({
    id: index + 1, state, place: '公共楼道', steps: []
  }))
  const { actions } = fixture(t, action => action === 'session' ? { role } : { role, orders })
  const list = page('pages/repairs/index')
  await list.refresh()
  assert.deepEqual(list.data.residentSections.map(section => [section.title, section.orders.map(order => order.id)]), [
    ['待你处理', [2, 5]],
    ['其他工单', [1, 3, 4]]
  ])
  list.viewOrder(event({ id: 2 }))
  assert.deepEqual(actions.at(-1), ['push', '/pages/repair-detail/index?id=2'])

  role = 'office'
  await list.refresh()
  assert.deepEqual(list.data.orders.map(order => order.id), [3])
  list.filter(event({ key: 'assigned' }))
  assert.deepEqual(list.data.orders.map(order => order.id), [1, 2, 4, 5])

  role = 'worker'
  await list.refresh()
  list.filter(event({ key: 'working' }))
  assert.deepEqual(list.data.orders.map(order => order.id), [1])
})

test('住户详情显示最新维修结果，逆序展示仍能刷新旧照片', async t => {
  let reads = 0
  let state = 'repaired'
  fixture(t, action => {
    assert.equal(action, 'repair')
    reads++
    const steps = [
      { text: '居民已提交报修', photos: ['report-' + reads] },
      { text: '未修好，已退回物业', photos: ['old-result-' + reads] },
      { text: '维修结果：已更换灯泡', photos: ['new-result-' + reads] }
    ]
    if (state === 'closed') steps.push({ text: '居民已确认完成', photos: [] })
    return { role: 'resident', order: { id: 23, state, place: '公共楼道', steps, photos: steps[0].photos } }
  })
  const previews = []
  wx.previewImage = ({ urls, current }) => previews.push([urls, current])
  const detail = page('pages/repair-detail/index')
  detail.onLoad({ id: 23 })
  await detail.refresh()
  assert.equal(detail.data.canConfirm, true)
  assert.equal(detail.data.residentResult.text, '已更换灯泡')
  assert.deepEqual(detail.data.residentSteps.map(step => step.key), ['23-2', '23-1', '23-0'])
  assert.deepEqual(detail.data.order.steps.map(step => step.key), ['23-0', '23-1', '23-2'])

  const { photos } = detail.data.residentSteps[1]
  detail.photosRequestedAt -= 120001
  await detail.previewPhotos(event({ photos, src: photos[0] }))
  assert.deepEqual(previews, [[['old-result-2'], 'old-result-2']])

  state = 'closed'
  await detail.refresh()
  assert.equal(detail.data.canConfirm, false)
  assert.equal(detail.data.residentResult, null)
  assert.equal(detail.data.residentSteps[0].text, '居民已确认完成')
})

test('设施位置可在离线时展开和搜索，恢复网络后地图沿用选中设施', t => {
  const { callHistory } = fixture(t, () => { throw new Error('设施列表无需调用云端') })
  let networkChange
  wx.getNetworkType = ({ success }) => success({ networkType: 'none' })
  wx.onNetworkStatusChange = callback => { networkChange = callback }
  wx.offNetworkStatusChange = callback => assert.equal(callback, networkChange)
  const map = page('pages/map/index')
  map.onLoad()
  assert.equal(map.data.offline, true)
  assert.equal(map.data.items.length, 6)
  assert.ok(map.data.items.every(item => item.location))
  assert.equal(map.data.expandedId, 1)

  map.pick(event({ id: 3 }))
  assert.equal(map.data.expandedId, 3)
  map.pick(event({ id: 3 }))
  assert.equal(map.data.expandedId, null)

  map.search(event({}, ' b1 '))
  assert.deepEqual(map.data.items.map(item => item.name), ['充电桩'])
  assert.equal(map.data.expandedId, 2)
  networkChange({ isConnected: true })
  assert.equal(map.data.offline, false)
  assert.equal(map.data.markers[0].id, 2)
  assert.equal(map.data.markers[0].callout.display, 'ALWAYS')

  map.clearSearch()
  map.markerTap({ detail: { markerId: 4 } })
  assert.equal(map.data.expandedId, 4)
  assert.equal(map.data.selected.id, 4)
  map.search(event({}, '不存在的设施'))
  assert.deepEqual(map.data.markers, [])
  assert.equal(map.data.expandedId, null)
  assert.deepEqual(callHistory, [])
  map.onUnload()
})

test('所有正式版路由、模板事件和本地素材存在', () => {
  for (const item of manifest.tabBar.list) {
    assert.ok(manifest.pages.includes(item.pagePath))
    for (const icon of [item.iconPath, item.selectedIconPath]) assert.ok(fs.existsSync(path.join(root, icon)), icon)
  }
  for (const route of manifest.pages) {
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(root, route + '.json'), 'utf8')), route)
    const view = fs.readFileSync(path.join(root, route + '.wxml'), 'utf8')
    const directory = path.dirname(path.join(root, route))
    const templates = [...view.matchAll(/<import src="([^"]+)"/g)].map(match => fs.readFileSync(path.resolve(directory, match[1]), 'utf8'))
    const handlers = page(route)
    const markup = [view, ...templates].join('\n')
    for (const [, handler] of markup.matchAll(/\b(?:bind|catch):?[a-z]+="(\w+)"/g)) {
      assert.equal(typeof handlers[handler], 'function', route + ' / ' + handler)
    }
    const script = fs.readFileSync(path.join(root, route + '.js'), 'utf8')
    for (const [asset] of (markup + script).matchAll(/\/assets\/[a-z0-9.-]+\.(?:jpe?g|png|gif|webp)/g)) {
      assert.ok(fs.existsSync(path.join(root, asset)), route + ' / ' + asset)
    }
  }
})

test('正式发布包缺少生产配置时不会连接体验库', t => {
  const file = require.resolve('../miniprogram/lib/formal')
  const original = global.wx
  delete require.cache[file]
  t.after(() => { global.wx = original; delete require.cache[file] })
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    cloud: { init: () => assert.fail('release must not initialize a preview environment') }
  }
  return assert.rejects(require(file).call('session'), /当前版本尚未连接社区服务/)
})

test('首页在加载失败后显示重试，恢复后显示云端工作与通知', async t => {
  let failed = true
  fixture(t, action => {
    assert.equal(action, 'home')
    if (failed) throw new Error('网络连接失败')
    return { role: 'resident', latest: { title: '检修通知' }, current: { id: 1, place: '门禁', state: 'waiting', steps: [] },
      messages: [{ key: 'post-5', kind: 'postHidden', reason: '体验下架', excerpt: '动态测试', time: '2026-12-03T10:12:00Z' }] }
  })
  const home = page('pages/home/index')
  await home.onShow()
  assert.equal(home.data.error, '网络连接失败')
  assert.equal(home.data.loading, false)
  failed = false
  await home.retry()
  assert.equal(home.data.latest.title, '检修通知')
  assert.equal(home.data.current.label, '待受理')
  assert.equal(home.data.messages[0].time, '12-03 18:12')
  assert.equal(home.data.messages[0].title, '你的邻里动态已下架')
  assert.equal(home.data.error, '')
  home.onHide()
})

test('首页根据标题识别停水停电，并保留公告的时间和影响范围', async t => {
  let latest
  fixture(t, () => ({ role: 'resident', latest }))
  const home = page('pages/home/index')
  t.after(() => home.onHide())
  for (const [title, important] of [['3–5 号楼临时停水', true], ['供电暂停通知', true], ['健身区检修通知', false]]) {
    latest = { title, body: '详情请查看公告', time_window: '09:00–12:00', impact: '3–5 号楼' }
    await home.refresh()
    assert.deepEqual(home.data.latest, { ...latest, important })
  }
  latest = null
  await home.refresh()
  assert.equal(home.data.latest, null)
})

test('住户通知优先展示停水停电，自动下架后更新分组并继续支持附件', async t => {
  const expiredAt = new Date(Date.now() - 1000).toISOString()
  const rows = [
    { id: 4, title: '日常通知' },
    { id: 3, title: '停水公告', time_window: '09:00–12:00', impact: '3幢', has_attachment: true },
    { id: 2, title: '请参加社区活动', has_attachment: true },
    { id: 1, title: '供电中断' },
    { id: 5, title: '上周临时停电', expires_at: expiredAt }
  ]
  const { actions } = fixture(t, (action, data) => {
    if (action === 'notices') return rows
    if (action === 'noticeAttachment') return 'https://example.test/photo-' + data.id
    throw new Error('unexpected action ' + action)
  })
  wx.previewImage = ({ urls }) => actions.push(['preview', urls])
  const notices = page('pages/notices/index')
  t.after(() => notices.onHide())
  await notices.onShow()
  assert.deepEqual(notices.data.importantNotices, [rows[1], rows[3]])
  assert.deepEqual(notices.data.otherNotices, [rows[0], rows[2]])
  await notices.previewAttachment(event({ id: 3 }))
  await notices.previewAttachment(event({ id: 2 }))
  assert.deepEqual(actions, [
    ['preview', ['https://example.test/photo-3']],
    ['preview', ['https://example.test/photo-2']]
  ])

  notices.setData({ notices: notices.data.notices.map(item => ({ ...item, expires_at: [1, 3].includes(item.id) ? expiredAt : null })) })
  notices.watchNoticeExpiry()
  assert.deepEqual(notices.data.importantNotices, [])
  assert.deepEqual(notices.data.otherNotices.map(item => item.id), [4, 2])

  const community = page('pages/notices/index')
  community.onLoad({ view: 'community' })
  await community.refresh()
  assert.equal(community.data.communityView, true)
  assert.deepEqual(community.data.notices.map(item => item.id), [4, 3, 2, 1])
  assert.deepEqual(community.data.importantNotices, [])
})

test('首页切换消息不清除红点，点开后只把当前消息标为已读', async t => {
  const { callHistory, actions } = fixture(t, (action, data) => {
    if (action === 'home') {
      assert.equal(data.includeMessages, true)
      return { role: 'resident', messages: [
        { key: 'aid-event-2', kind: 'aidConfirmed', aidId: 3, unread: true },
        { key: 'post-1', kind: 'postHidden', reason: '体验下架', unread: true }
      ] }
    }
    assert.equal(action, 'readHomeMessage')
    return true
  })
  const home = page('pages/home/index')
  await home.onShow()
  assert.equal(home.data.hasUnread, true)
  home.pauseMessageSwipe()
  assert.equal(home.data.autoplayMessages, false)
  home.settleMessageSwipe()
  assert.equal(callHistory.length, 1)
  await home.openMessage(event({ key: 'post-1' }))
  assert.equal(home.data.hasUnread, true)
  assert.equal(home.data.messages[1].unread, false)
  assert.match(actions.at(-1)[1].content, /体验下架/)
  actions.at(-1)[1].complete()
  await home.openMessage(event({ key: 'aid-event-2' }))
  assert.equal(home.data.hasUnread, false)
  assert.deepEqual(actions.at(-1), ['push', '/pages/aid/index?id=3'])
  await home.onShow()
  assert.equal(home.data.hasUnread, false)
  home.onHide()
})

test('手动滑动时暂停自动轮播，松手后再更新消息卡片', async t => {
  fixture(t, () => ({ role: 'resident', messages: [
    { key: 'post-1', kind: 'postHidden', unread: true },
    { key: 'aid-event-2', kind: 'aidAccepted', unread: true }
  ] }))
  const markup = fs.readFileSync(path.join(root, 'pages/home/index.wxml'), 'utf8')
  const swiper = markup.match(/<swiper\b[^>]+>/)[0]
  assert.doesNotMatch(swiper, /\b(?:current|bindchange)=/)

  const home = page('pages/home/index')
  t.after(() => home.onHide())
  await home.onShow()
  home.pauseMessageSwipe()
  home.showMessages([{ key: 'aid-event-3', kind: 'aidCompleted', unread: true }])
  assert.equal(home.data.messages[0].key, 'post-1')
  assert.equal(home.data.autoplayMessages, false)
  home.settleMessageSwipe()
  assert.equal(home.data.messages[0].key, 'post-1')
  await new Promise(resolve => setTimeout(resolve, 480))
  assert.equal(home.data.messages[0].key, 'aid-event-3')
  assert.equal(home.data.autoplayMessages, true)
  assert.equal(home.data.hasUnread, true)
})

test('住户从我的打开互助记录，待本人确认置顶，返回后更新列表', async t => {
  let role = 'resident'
  const created_at = '2026-12-05T08:40:00Z'
  let rows = [
    { id: 21, status: 'published', state: 'helping', helper: true, created_at },
    { id: 22, status: 'published', state: 'review', own: true, created_at },
    { id: 23, status: 'published', state: 'review', helper: true, created_at },
    { id: 24, status: 'published', state: 'done', participated: true, created_at },
    { id: 25, status: 'pending', state: 'open', own: true, created_at }
  ]
  const { callHistory, actions } = fixture(t, (action, data) => {
    if (action === 'session') return { role }
    assert.equal(action, 'aidBoard')
    assert.deepEqual(data, { mine: true })
    return rows
  })
  const me = page('pages/me/index')
  await me.refresh()
  me.go(event({ name: 'aid' }))
  assert.deepEqual(actions.at(-1), ['push', '/pages/aid/records/index'])

  const records = page('pages/aid/records/index')
  await records.onShow()
  assert.deepEqual(records.data.sections.map(section => [section.title, section.items.map(item => item.id)]), [
    ['待我处理', [22]], ['其他记录', [21, 23, 24, 25]]
  ])
  assert.equal(records.data.sections[0].items[0].label, '待我确认')
  assert.equal(records.data.sections[0].items[0].time, '12月5日 16:40')
  assert.equal(records.data.sections[1].items[1].label, '待发布者确认')
  assert.equal(records.data.sections[1].items[2].participation, '曾接单')
  records.openAid(event({ id: 22 }))
  assert.deepEqual(actions.at(-1), ['push', '/pages/aid/index?id=22'])

  rows = rows.map(row => row.id === 22 ? { ...row, state: 'done' } : row)
  await records.onShow()
  assert.deepEqual(records.data.sections.map(section => section.title), ['其他记录'])

  role = 'office'
  await records.onShow()
  assert.equal(records.data.restricted, true)
  assert.deepEqual(records.data.sections, [])
  assert.equal(callHistory.at(-1).action, 'session')
})

test('住户的已报名活动只显示本人报名的近期活动，取消后立即移出列表', async t => {
  const { actions } = fixture(t, (action, data) => {
    if (action === 'activityBoard') return {
      role: 'resident', groups: [], rows: [
        { id: 1, category: 'badminton', title: '已报名活动', signedUp: true, remaining: 0 },
        { id: 2, category: 'chess', title: '未报名活动', signedUp: false, remaining: 4 },
        { id: 3, category: 'fitness', title: '我发起的活动', organizer: true, signedUp: false, remaining: 5 }
      ]
    }
    assert.equal(action, 'activityRsvp')
    assert.deepEqual(data, { id: 1, joined: false })
    return { joined: false, remaining: 1 }
  })
  const me = page('pages/me/index')
  me.setData({ account: { role: 'resident' } })
  me.go(event({ name: 'registered' }))
  assert.deepEqual(actions.at(-1), ['push', '/pages/activities/index?view=registered'])
  const board = page('pages/activities/index')
  board.onLoad({ view: 'registered' })
  await board.onShow()
  assert.deepEqual(board.data.items.map(item => item.id), [1])
  await board.rsvp(event({ id: 1 }))
  assert.deepEqual(board.data.items, [])
  board.browseUpcoming()
  assert.deepEqual(actions.at(-1), ['push', '/pages/activities/index'])

  const publicBoard = page('pages/activities/index')
  publicBoard.onLoad({})
  await publicBoard.onShow()
  assert.deepEqual(publicBoard.data.items.map(item => item.id), [1, 2, 3])
})

test('住户已加入的小组可打开对应活动，退出最后一个小组后可浏览全部小组', async t => {
  let groups = ['chess']
  const rows = [
    { id: 1, category: 'chess', signedUp: true, remaining: 2 },
    { id: 2, category: 'fitness', signedUp: false, remaining: 2 }
  ]
  const { actions } = fixture(t, (action, data) => {
    if (action === 'activityBoard') return { role: 'resident', groups, rows }
    assert.equal(action, 'groupMembership')
    assert.deepEqual(data, { category: 'chess', joined: false })
    groups = []
    return { joined: false }
  })
  const joined = page('pages/activities/index')
  joined.onLoad({ view: 'mine' })
  await joined.onShow()
  assert.deepEqual(joined.data.groups.map(group => group.id), ['chess'])
  joined.select(event({ id: 'chess' }))
  assert.deepEqual(actions.at(-1), ['push', '/pages/activities/index?category=chess'])
  assert.equal(joined.data.mine, true)

  const upcoming = page('pages/activities/index')
  upcoming.onLoad({ category: 'chess' })
  await upcoming.onShow()
  assert.deepEqual(upcoming.data.items.map(item => item.id), [1])

  await joined.membership(event({ id: 'chess' }))
  assert.deepEqual(joined.data.groups, [])
  assert.equal(joined.data.rows[0].signedUp, true)
  joined.select(event({ id: 'all' }))
  assert.deepEqual(actions.at(-1), ['push', '/pages/activities/index?view=groups'])

  const all = page('pages/activities/index')
  all.onLoad({ view: 'groups' })
  await all.onShow()
  assert.equal(all.data.showGroups, true)
  assert.deepEqual(all.data.groups.map(group => group.id), ['badminton', 'chess', 'fitness'])
})

test('邻里优先显示可接的求助，并读取最近一场活动', async t => {
  const created_at = '2026-12-03T10:00:00Z'
  const tasks = [
    { id: 1, status: 'published', state: 'done', created_at },
    { id: 2, status: 'published', state: 'open', own: true, created_at },
    { id: 3, status: 'published', state: 'open', created_at }
  ]
  const upcoming = { id: 8, category: 'badminton', title: '周末羽毛球', remaining: 6 }
  fixture(t, (action, data) => {
    if (action === 'session') return { role: 'resident' }
    if (action === 'aidBoard') return data.mine ? [tasks[1]] : tasks
    assert.equal(action, 'activityBoard')
    return { rows: [upcoming, { ...upcoming, id: 9 }] }
  })
  const neighbors = page('pages/neighbors/index')
  await neighbors.select(event({ tab: 'aid' }))
  assert.deepEqual(neighbors.data.aidSections.map(({ tasks }) => tasks.map(({ id }) => id)), [[3], [1, 2]])
  await neighbors.filter(event({ mine: 'yes' }))
  assert.equal(neighbors.data.aidSections[0].tasks[0].id, 2)
  await neighbors.select(event({ tab: 'clubs' }))
  assert.equal(neighbors.data.upcoming.id, 8)
  assert.equal(neighbors.data.upcoming.remaining, 6)
})

test('物业在邻里动态直接下架并可打开待处理举报', async t => {
  let visible = true
  const { callHistory, actions } = fixture(t, (action, data) => {
    if (action === 'session') return { role: 'office' }
    if (action === 'publishedPosts') return visible ? [{ id: 5, created_at: '2026-12-03T10:12:00Z' }] : []
    assert.equal(action, 'hidePost')
    assert.deepEqual(data, { id: 5, reason: '测试下架' })
    visible = false
    return 5
  })
  const neighbors = page('pages/neighbors/index')
  await neighbors.refresh()
  assert.equal(neighbors.data.posts[0].id, 5)
  neighbors.openReports()
  assert.deepEqual(actions.at(-1), ['push', '/pages/moderation/index?tab=reports'])
  const moderation = page('pages/moderation/index')
  moderation.onLoad({ tab: 'reports' })
  assert.equal(moderation.data.tab, 'reports')
  neighbors.hidePost(event({ id: 5 }))
  const [, modal] = actions.at(-1)
  modal.success({ confirm: true, content: '测试下架' })
  assert.equal(callHistory.at(-1).action, 'hidePost')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(neighbors.data.posts.length, 0)
})

test('邻里动态上传中断后复用同一请求和已上传图片', async t => {
  let failed = true
  const { callHistory, actions } = fixture(t, (action, data) => {
    if (action === 'session') return { role: 'resident' }
    if (action === 'postPhotoUpload') {
      if (data.slot === 1 && failed) throw new Error('网络连接失败')
      return 'photo-' + data.slot
    }
    assert.equal(action, 'postPublish')
    return 1
  })
  const post = page('pages/post/index')
  await post.onLoad()
  post.setData({ body: '体验动态', photos: ['first.jpg', 'second.jpg'] })
  await post.publish()
  assert.equal(post.data.submitting, false)
  assert.deepEqual(actions.at(-1), ['toast', '网络连接失败'])
  failed = false
  await post.publish()
  const uploads = callHistory.filter(entry => entry.action === 'postPhotoUpload')
  assert.deepEqual(uploads.map(entry => entry.data.slot), [0, 1, 1])
  assert.equal(new Set(uploads.map(entry => entry.data.requestId)).size, 1)
  assert.deepEqual(callHistory.at(-1).data.photoKeys, ['photo-0', 'photo-1'])
  assert.deepEqual(actions.at(-1), ['back'])
})

test('物业发码滚轮按幢、单元、室联动，取消保留上次选择，重试复用请求', async t => {
  let role = 'resident'
  let failure = true
  const { callHistory, actions } = fixture(t, (action, data) => {
    if (action === 'session') return { role }
    if (action === 'inviteHousePicker') return [
      { id: 7, building: 1, unit: 1, room: '201' },
      { id: 8, building: 3, unit: 2, room: '301' },
      { id: 9, building: 3, unit: 2, room: '302' },
      { id: 10, building: 3, unit: 3, room: '101' }
    ]
    assert.equal(action, 'inviteIssue')
    assert.equal(data.homeId, 8)
    if (failure) throw new Error('网络连接失败')
    return { address: '体验房屋 101', code: 'FE1234567890ABCD', usesLeft: 2, expiresAt: '2026-12-06T10:00:00Z' }
  })
  const invites = page('pages/resident-invites/index')
  await invites.onShow()
  assert.equal(invites.data.allowed, false)
  await invites.issue()
  assert.equal(callHistory.length, 1)
  role = 'office'
  await invites.onShow()
  assert.deepEqual(invites.data.range, [['1幢', '3幢'], ['1单元'], ['201室']])
  invites.scrollHouse({ detail: { column: 0, value: 1 } })
  assert.deepEqual(invites.data.range, [['1幢', '3幢'], ['2单元', '3单元'], ['301室', '302室']])
  invites.selectRoom(event({}, [1, 0, 0]))
  invites.scrollHouse({ detail: { column: 1, value: 1 } })
  assert.deepEqual(invites.data.range[2], ['101室'])
  invites.cancelSelection()
  assert.deepEqual(invites.data.range[2], ['301室', '302室'])
  assert.deepEqual(invites.data.room, { address: '3幢2单元301室', id: 8 })
  await invites.issue()
  assert.equal(invites.data.issueError, '网络连接失败')
  failure = false
  await invites.issue()
  const attempts = callHistory.filter(entry => entry.action === 'inviteIssue')
  assert.deepEqual(attempts[0].data, attempts[1].data)
  assert.equal(invites.data.invite.expiry, '2026-12-06 18:00')
  assert.equal(invites.data.invite.address, '3幢2单元301室')
  invites.copy()
  assert.deepEqual(actions.at(-1), ['copy', 'FE1234567890ABCD'])
  invites.onHide()
  assert.equal(invites.data.invite, null)
})
