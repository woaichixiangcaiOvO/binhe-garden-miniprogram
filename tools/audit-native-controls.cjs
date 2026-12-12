/* Visual state audit of the real local Web adapter. Fixtures and state overrides
 * run only in the check script's disposable database/browser, never production. */
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')

module.exports = async function audit(ctx) {
  const { browser, resident, pageFor, call, client, account, admin, invite, repairId, aidId, base, password, output, errors } = ctx
  const directory = path.join(output, 'controls')
  fs.mkdirSync(directory, { recursive: true })
  account.resident2 = client()
  await account.resident2('register', { login: 'resident2', password, name: '另一位邻居的较长昵称', code: invite.code })
  const people = { resident, office: await pageFor('office'), worker: await pageFor('worker'), resident2: await pageFor('resident2') }
  const longOfficeCode = await admin('staff-invite', { role: 'office' })
  account.officeLong = client()
  await account.officeLong('register', { login: 'office-long', password, name: 'ABCDEFGHIJKLMNOPQRSTUVWXYZABCD', code: longOfficeCode.code })
  people.officeLong = await pageFor('office-long')
  account.residentLong = client()
  await account.residentLong('register', { login: 'resident-long', password, name: 'ABCDEFGHIJKLMNOPQRSTUVWXY12345', code: invite.code })
  people.residentLong = await pageFor('resident-long')
  await call('residentLong', 'postPublish', { body: '长昵称作者的布局检查动态', requestId: randomUUID() })
  const long = '这是用于检查按钮弹窗和文字换行的较长内容，'.repeat(6)
  await call('resident2', 'postPublish', { body: '带评论和举报的排版检查动态', requestId: randomUUID() })
  const posts = await call('resident', 'neighborhoodFeed')
  const post = posts.find(item => item.body === '带评论和举报的排版检查动态')
  await call('resident', 'commentCreate', { id: post.id, body: '等待审核的长评论，'.repeat(10), requestId: randomUUID() })
  await call('resident', 'report', { id: post.id, reason: '需要物业查看的举报原因，'.repeat(8) })
  const contactAid = await call('resident2', 'aidCreate', { title: '需要帮忙搬运一件物品的长标题检查', body: long, phone: '13800000000', consent: true, requestId: randomUUID() })
  const contactId = typeof contactAid === 'number' ? contactAid : contactAid.id
  await call('resident', 'groupMembership', { category: 'badminton', joined: true })
  await call('resident', 'groupMembership', { category: 'chess', joined: true })
  await call('resident2', 'activityCreate', { category: 'chess', title: '一个用于检查长名称和按钮排版的社区象棋活动', place: '社区活动中心内靠近东侧入口的活动室', date: '2027-02-01', clock: '10:00', capacity: 2, requestId: randomUUID() })
  const cases = []
  const add = (name, role, route, setup, synthetic = false) => cases.push({ name, role, route, setup, synthetic })
  const click = name => p => p.getByRole('button', { name, exact: true }).click()
  const patch = data => p => p.evaluate(data => page.setData(data), data)
  const modalCancel = async p => { await p.locator('#native-dialog[open]').waitFor(); await p.keyboard.press('Escape') }
  const keyboard = async (p, height = 260) => {
    await p.evaluate(height => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - height })
      visualViewport.dispatchEvent(new Event('resize'))
    }, height)
  }

  add('home', 'resident', 'pages/home/index')
  add('photo-preview-dialog', 'resident', 'pages/home/index', p => p.evaluate(() => wx.previewImage({ urls: ['/assets/binbin-river.jpg','/assets/binbin-river.jpg','/assets/binbin-river.jpg'], current: '/assets/binbin-river.jpg' })), true)
  add('map-list', 'resident', 'pages/map/index')
  add('map-search-empty', 'resident', 'pages/map/index', p => p.getByRole('textbox').fill('不存在的设施'))
  for (const facility of ['充电桩','健身区','垃圾投放点','非机动车停放点','公共洗手间']) add('map-expand-' + facility, 'resident', 'pages/map/index', p => p.getByRole('button', { name: facility, exact: true }).click())
  add('home-empty', 'resident', 'pages/home/index', patch({ latest: null, activity: null, current: null, messages: [], hasUnread: false }), true)
  add('home-error-retry', 'resident', 'pages/home/index', patch({ error: long }), true)
  add('home-message-dialog', 'resident', 'pages/home/index', async p => {
    await p.evaluate(long => page.setData({ messages: [{ key: 'layout-message', title: '社区动态处理结果通知', excerpt: long, reason: long, unread: false }], hasUnread: false }), long)
    await p.locator('.message-card').first().click()
  }, true)
  for (const role of ['resident', 'office', 'worker']) {
    add('me-' + role, role, 'pages/me/index')
    add('privacy-' + role, role, 'pages/me/index', p => p.getByRole('button', { name: /用户隐私保护指引/ }).click())
    add('more-menu-' + role, role, 'pages/me/index', click('更多操作'))
    add('repair-list-' + role, role, 'pages/repairs/index')
    add('repair-list-empty-' + role, role, 'pages/repairs/index', patch({ orders: [], residentSections: [] }), true)
  }
  add('me-long-name-address', 'resident', 'pages/me/index', p => p.evaluate(() => page.setData({ account: { ...page.data.account, name: '一位拥有十六个汉字昵称的花园居民', address: '钱塘滨和花园第十六幢第三单元二十五楼2501室' } })), true)
  add('me-long-actual', 'residentLong', 'pages/me/index')
  add('me-guest', 'resident', 'pages/me/index', patch({ account: { role: 'guest', name: '尚未绑定房屋的居民' } }), true)
  for (const tab of ['邻里动态', '邻里互助', '兴趣小组']) {
    for (const role of ['resident', 'office']) {
      add('neighbors-' + role + '-' + tab, role, 'pages/neighbors/index', tab === '邻里动态' ? undefined : click(tab))
      add('neighbors-empty-' + role + '-' + tab, role, 'pages/neighbors/index', async p => {
        if (tab !== '邻里动态') await click(tab)(p)
        await ready(p)
        await patch({ posts: [], aidSections: [], upcoming: null })(p)
      }, true)
    }
  }
  add('aid-mine-filter', 'resident', 'pages/neighbors/index', async p => { await click('邻里互助')(p); await ready(p); await click('我参与的')(p) })
  add('comment-bar', 'resident', 'pages/neighbors/index', async p => { await p.getByRole('button', { name: '评论', exact: true }).first().click(); await p.getByPlaceholder('写评论…').fill('检查评论输入框和发送按钮的排版') })
  add('comment-bar-keyboard', 'resident', 'pages/neighbors/index', async p => {
    await p.getByRole('button', { name: '评论', exact: true }).first().click()
    await keyboard(p)
    await patch({ keyboard: 260 })(p)
  }, true)
  add('post-report-dialog', 'resident', 'pages/neighbors/index', async p => { await p.locator('.post').filter({ hasText: post.body }).getByRole('button', { name: '举报', exact: true }).click(); await p.locator('#native-dialog textarea').fill(long.slice(0, 150)) })
  add('post-hide-dialog', 'office', 'pages/neighbors/index', async p => { await p.getByRole('button', { name: '下架动态', exact: true }).first().click(); await p.locator('#native-dialog textarea').fill(long.slice(0, 150)) })
  add('reason-dialog-keyboard', 'resident', 'pages/neighbors/index', async p => {
    await p.locator('.post').filter({ hasText: post.body }).getByRole('button', { name: '举报', exact: true }).click()
    await keyboard(p)
    await p.locator('#native-dialog textarea').fill(long.slice(0, 150))
  }, true)
  add('toast-long-message', 'resident', 'pages/neighbors/index', p => p.evaluate(() => wx.showToast({ title: '文件读取失败：' + 'A'.repeat(100) })), true)
  for (const view of ['', '?view=groups', '?view=mine', '?view=registered', '?category=chess']) {
    add('activities' + view, 'resident', 'pages/activities/index' + view)
  }
  for (const view of ['?view=mine', '?view=registered']) add('activities-empty' + view, 'resident', 'pages/activities/index' + view, patch({ groups: [], rows: [], items: [] }), true)
  add('activities-office', 'office', 'pages/activities/index?view=groups')
  add('notices', 'resident', 'pages/notices/index')
  add('notices-office', 'office', 'pages/notices/index?view=community')
  add('notices-empty', 'resident', 'pages/notices/index', patch({ notices: [], importantNotices: [], otherNotices: [] }), true)
  add('notice-long-title', 'resident', 'pages/notices/index', patch({ importantNotices: [{ id: 900, title: '社区公共设施例行维护通知以及具体安排说明', body: long, time_window: '2027-02-01 09:00—2027-02-01 18:00', impact: '第十六幢第三单元全部公共楼道照明和门禁', document_name: '一份名称很长的社区设施维护时间与影响范围说明文件.docx' }], otherNotices: [] }), true)
  add('post-publish', 'resident', 'pages/post/index')
  add('post-publish-error', 'resident', 'pages/post/index', patch({ error: long }), true)
  add('post-publish-busy', 'resident', 'pages/post/index', patch({ submitting: true }), true)
  add('post-publish-keyboard', 'resident', 'pages/post/index', async p => { await keyboard(p); await patch({ keyboard: 260 })(p) }, true)
  add('repair-form', 'resident', 'pages/form/index?kind=repair')
  add('repair-form-other', 'resident', 'pages/form/index?kind=repair', async p => { await p.locator('.native-picker select').nth(0).selectOption('4'); await p.locator('.native-picker select').nth(1).selectOption('3') })
  add('profile-form', 'resident', 'pages/form/index?kind=profile')
  add('join-form', 'resident', 'pages/form/index?kind=join', patch({ valid: true, error: '', fields: { code: '', name: '', phone: '' } }), true)
  add('event-form', 'resident', 'pages/form/index?kind=event')
  add('event-form-other', 'resident', 'pages/form/index?kind=event', async p => { await p.locator('.native-picker select').selectOption('3'); await p.getByRole('textbox', { name: '总名额，含发起人，必填', exact: true }).fill('100') })
  add('aid-form', 'resident', 'pages/form/index?kind=task')
  add('aid-form-contact', 'resident', 'pages/form/index?kind=task', async p => { await p.getByRole('textbox', { name: '联系电话，选填', exact: true }).fill('13800000000'); await p.getByRole('checkbox').check() })
  add('aid-form-office', 'office', 'pages/form/index?kind=task', async p => { await p.getByPlaceholder('请输入 11 位手机号').fill('13800000000'); await p.getByRole('checkbox').check() })
  add('notice-form-maintenance', 'office', 'pages/form/index?kind=notice')
  add('notice-form-daily', 'office', 'pages/form/index?kind=notice', click('日常通知'))
  add('notice-form-expiry', 'office', 'pages/form/index?kind=notice', async p => { await p.getByRole('checkbox').check() })
  add('notice-form-attachment', 'office', 'pages/form/index?kind=notice', patch({ document: { name: '一份名称很长的社区设施维护时间与影响范围说明文件.docx' }, documentMessage: long }), true)
  add('form-retry', 'resident', 'pages/form/index?kind=repair', patch({ retrySubmission: true }), true)
  add('form-loading-button', 'resident', 'pages/form/index?kind=repair', patch({ submitting: true }), true)
  add('form-keyboard', 'resident', 'pages/form/index?kind=task', async p => { await keyboard(p); await patch({ keyboard: 260 })(p) }, true)
  for (const tab of ['已发布动态', '待审核', '待处理举报']) {
    add('moderation-' + tab, 'office', 'pages/moderation/index', tab === '已发布动态' ? undefined : click(tab))
    add('moderation-empty-' + tab, 'office', 'pages/moderation/index', async p => { if (tab !== '已发布动态') await click(tab)(p); await ready(p); await patch({ published: [], pending: [], reports: [] })(p) }, true)
  }
  add('moderation-approve-dialog', 'office', 'pages/moderation/index', async p => { await click('待审核')(p); await p.getByRole('button', { name: '通过', exact: true }).first().click() })
  add('moderation-reject-dialog', 'office', 'pages/moderation/index', async p => { await click('待审核')(p); await p.getByRole('button', { name: '驳回', exact: true }).first().click(); await p.locator('#native-dialog textarea').fill(long.slice(0, 150)) })
  for (const action of ['保留', '下架']) add('moderation-report-' + action, 'office', 'pages/moderation/index?tab=reports', async p => { await p.getByRole('button', { name: action, exact: true }).first().click() })
  add('house-picker', 'office', 'pages/resident-invites/index', click('选择幢、单元和室号'))
  add('house-selected', 'office', 'pages/resident-invites/index', async p => { await click('选择幢、单元和室号')(p); await p.locator('#native-dialog').getByRole('button', { name: '确定', exact: true }).click() })
  add('house-invite-result', 'office', 'pages/resident-invites/index', patch({ invite: { address: '第十六幢第三单元2501室', code: '1234567890ABCDEF', usesLeft: 3, expiry: '2027-02-01 12:00' } }), true)
  add('aid-owner', 'resident', 'pages/aid/index?id=' + aidId)
  add('aid-open', 'resident', 'pages/aid/index?id=' + contactId)
  add('aid-report-dialog', 'resident', 'pages/aid/index?id=' + contactId, async p => { await click('举报')(p); await p.locator('#native-dialog textarea').fill(long.slice(0, 150)) })
  add('aid-take-dialog', 'resident', 'pages/aid/index?id=' + contactId, click('我来帮忙'))
  add('aid-records', 'resident', 'pages/aid/records/index')
  add('aid-records-empty', 'resident', 'pages/aid/records/index', patch({ sections: [] }), true)
  add('repair-resident-waiting', 'resident', 'pages/repair-detail/index?id=' + repairId)
  add('repair-office-waiting', 'office', 'pages/repair-detail/index?id=' + repairId)
  add('worker-sheet', 'office', 'pages/repair-detail/index?id=' + repairId, click('选择维修人员'))
  add('worker-confirm', 'office', 'pages/repair-detail/index?id=' + repairId, async p => { await click('选择维修人员')(p); await p.locator('.office-worker-list button').filter({ hasText: 'worker' }).first().click() })
  add('repair-retry', 'office', 'pages/repair-detail/index?id=' + repairId, patch({ retryAction: true, saving: false }), true)

  // Distinct real records keep every repair/aid lifecycle stage available.
  const workerId = (await call('office', 'workers')).find(w => w.name === 'worker').id
  async function orderAt(stage) {
    const id = await call('resident', 'create', { place: '第十六幢第三单元公共楼道', body: stage + '状态的长描述公共照明与门禁设施报修记录', requestId: randomUUID() })
    await call('office', 'assign', { id, workerId, requestId: randomUUID() })
    if (stage === 'assigned') return id
    await call('worker', 'start', { id, requestId: randomUUID() })
    if (stage === 'working') return id
    await call('worker', 'result', { id, body: '维修结果和处理说明，'.repeat(12), outcome: stage === 'unfixed' ? 'unfixed' : 'fixed', requestId: randomUUID() })
    if (stage === 'closed' || stage === 'reopened') await call('resident', stage === 'closed' ? 'confirm' : 'reopen', { id, requestId: randomUUID() })
    return id
  }
  const workingId = await orderAt('working')
  add('result-form', 'worker', 'pages/form/index?kind=result&id=' + workingId)
  add('result-form-unfixed', 'worker', 'pages/form/index?kind=result&id=' + workingId, click('未修好'))
  for (const stage of ['assigned', 'working', 'repaired', 'unfixed', 'closed', 'reopened']) {
    const id = stage === 'working' ? workingId : await orderAt(stage)
    for (const role of ['resident', 'office', 'worker']) add('repair-' + role + '-' + stage, role, 'pages/repair-detail/index?id=' + id)
    if (stage === 'repaired') {
      add('repair-confirm-dialog', 'resident', 'pages/repair-detail/index?id=' + id, click('确认完成'))
      add('repair-reopen-dialog', 'resident', 'pages/repair-detail/index?id=' + id, click('仍有问题'))
    }
  }
  for (const filter of ['待受理', '已派单']) add('office-repairs-' + filter, 'office', 'pages/repairs/index', click(filter))
  for (const filter of ['已派单', '维修中', '待确认']) add('worker-repairs-' + filter, 'worker', 'pages/repairs/index', click(filter))
  for (const stage of ['helping', 'review', 'done', 'thanked']) {
    const raw = await call('resident', 'aidCreate', { title: stage + '状态的邻里无偿求助', body: long, phone: '13800000000', consent: true, requestId: randomUUID() })
    const id = typeof raw === 'number' ? raw : raw.id
    await call('resident2', 'aidChange', { id, verb: 'take', requestId: randomUUID() })
    if (stage !== 'helping') await call('resident2', 'aidChange', { id, verb: 'helped', requestId: randomUUID() })
    if (stage === 'done' || stage === 'thanked') await call('resident', 'aidChange', { id, verb: 'confirm', requestId: randomUUID() })
    if (stage === 'thanked') await call('resident', 'aidChange', { id, verb: 'thank', requestId: randomUUID() })
    for (const role of ['resident', 'resident2', 'office']) add('aid-' + role + '-' + stage, role, 'pages/aid/index?id=' + id)
    if (stage === 'helping') {
      add('aid-contact-dialog', 'resident2', 'pages/aid/index?id=' + id, click('查看电话并联系'))
      add('aid-giveup-dialog', 'resident2', 'pages/aid/index?id=' + id, click('无法帮忙'))
      add('aid-helped-dialog', 'resident2', 'pages/aid/index?id=' + id, click('已帮完'))
    }
    if (stage === 'review') add('aid-confirm-dialog', 'resident', 'pages/aid/index?id=' + id, click('确认完成'))
    if (stage === 'done') add('aid-thank-dialog', 'resident', 'pages/aid/index?id=' + id, click('发一句谢谢'))
  }
  add('word-document-dialog', 'resident', 'pages/notices/index', p => p.getByRole('button', { name: /通知.docx/ }).first().click())
  add('pdf-document-dialog', 'resident', 'pages/notices/index', p => p.getByRole('button', { name: /通知.pdf/ }).first().click())

  const pendingAid = await call('office', 'aidCreate', { title: '等待审核的物业求助', body: long, requestId: randomUUID() })
  add('aid-pending', 'office', 'pages/aid/index?id=' + (typeof pendingAid === 'number' ? pendingAid : pendingAid.id))

  const adminContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await adminContext.addCookies(admin.cookie().split('; ').map(pair => {
    const separator = pair.indexOf('=')
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: base, httpOnly: true }
  }))
  people.admin = await adminContext.newPage()
  people.admin.on('pageerror', e => errors.push(e.message))
  await people.admin.goto(base + '/login')
  await people.admin.locator('#administration:not([hidden]) .staff-row').first().waitFor()
  const anonymous = await browser.newContext({ viewport: { width: 390, height: 844 } })
  people.anonymous = await anonymous.newPage()
  people.anonymous.on('pageerror', e => errors.push(e.message))
  await people.anonymous.goto(base + '/login')
  const legacy = (name, role, route, setup, selector) => cases.push({ name, role, route, setup, legacy: true, selector })
  legacy('web-login', 'anonymous', '/login', undefined, '#login:not([hidden])')
  legacy('web-registration', 'anonymous', '/login', p => p.locator('#show-register').click(), '#login:not([hidden])')
  legacy('admin-house-and-staff', 'admin', '/login', undefined, '#administration:not([hidden]) .staff-row')
  legacy('admin-long-staff-row', 'admin', '/login', p => p.locator('.staff-row').filter({ hasText: 'ABCDEFGHIJKLMNOPQRSTUVWXYZABCD' }).scrollIntoViewIfNeeded(), '#administration:not([hidden]) .staff-row')
  for (const role of ['office', 'worker', 'officeLong', 'resident']) {
    legacy('workbench-' + role, role, '/workbench', undefined, '#workspace:not([hidden])')
    legacy('workbench-detail-' + role, role, '/workbench', p => p.locator('#orders button').first().click(), '#orders button')
  }
  legacy('workbench-create-form', 'resident', '/workbench', p => p.locator('#new-repair').click(), '#workspace:not([hidden])')
  legacy('workbench-dispatch-form', 'office', '/workbench', p => p.locator('#orders button').filter({ hasText: '已存在的工单' }).click(), '#orders button')
  legacy('workbench-result-form', 'worker', '/workbench', p => p.locator('#orders button').filter({ hasText: 'working状态' }).click(), '#orders button')
  legacy('workbench-confirm-actions', 'resident', '/workbench', p => p.locator('#orders button').filter({ hasText: 'repaired状态' }).click(), '#orders button')
  legacy('workbench-house-lookup', 'office', '/workbench', async p => {
    await p.locator('#resident-invitations summary').click()
    await p.locator('#find-home input').fill('3幢')
    await p.locator('#find-home button').click()
    await p.locator('#issue-resident:not([hidden])').waitFor()
  }, '#workspace:not([hidden])')

  const all = [], failures = []
  async function ready(p) {
    await p.waitForFunction(() => !/正在加载|正在连接社区服务/.test(document.querySelector('#native-page')?.innerText || ''))
  }
  async function check(p, test, width, large) {
    // Capture settled visuals, not the translucent first frame of a transition.
    await p.evaluate(() => Promise.allSettled(document.getAnimations()
      .filter(animation => animation.effect.getComputedTiming().endTime < 1000)
      .map(animation => animation.finished)))
    const metrics = await p.evaluate(() => {
      const native = document.querySelector('#native-page')
      const main = (native || document.querySelector('main')).getBoundingClientRect()
      const dialog = document.querySelector('#native-dialog[open]')
      const mask = document.querySelector('#native-page .mask')
      const root = dialog || mask || native || document.body
      const issues = []
      const choices = [...root.querySelectorAll('.result-choice .result-option')]
      if (choices.length) {
        const selected = choices.filter(choice => choice.getAttribute('aria-pressed') === 'true')
        const backgrounds = new Set(choices.map(choice => getComputedStyle(choice).backgroundColor))
        if (selected.length !== 1 || backgrounds.size < 2) issues.push({ kind: 'indistinct-selection' })
      }
      for (const row of root.querySelectorAll('.native-picker .menu-row')) {
        if (row.offsetHeight < 44) issues.push({ kind: 'small-invitation-picker' })
      }
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) issues.push({ kind: 'document-overflow', scroll: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth })
      const visible = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
      const controls = [...root.querySelectorAll('button,input,textarea,select')].filter(visible)
      const fixed = []
      for (const e of controls) {
        const r = e.getBoundingClientRect(), css = getComputedStyle(e)
        if (!r.width || !r.height) continue
        const label = (e.innerText || e.getAttribute('aria-label') || e.placeholder || e.tagName).slice(0, 45)
        const fail = kind => issues.push({ kind, label, class: e.className, x: r.x, right: r.right, width: r.width })
        if (r.left < -.75 || r.right > document.documentElement.clientWidth + .75) fail('viewport-overflow')
        if (!dialog && css.position === 'fixed' && (r.left < main.left - .75 || r.right > main.right + .75)) fail('app-column-overflow')
        if (e.tagName === 'BUTTON' && e.clientWidth && e.scrollWidth > e.clientWidth + 2 && !e.querySelector('.message-line')) fail('button-content-overflow')
        if (css.position === 'fixed') fixed.push({ label, top: r.top, bottom: r.bottom })
        if (e.matches('.floating,.activity-create') && r.bottom > innerHeight + .75) fail('floating-below-screen')
        if (e.matches('.floating.btn') && r.width >= main.width * .8) fail('capsule-too-wide')
        const siblings = e.parentElement ? [...e.parentElement.children].filter(s => s !== e && s.tagName === 'BUTTON' && visible(s)) : []
        if (e.tagName === 'BUTTON' && !e.closest('.native-picker')) for (const s of siblings) {
          const b = s.getBoundingClientRect()
          if (Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1 && Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1) fail('sibling-buttons-overlap')
        }
      }
      const viewportTop = visualViewport?.offsetTop || 0
      const visibleBottom = viewportTop + (visualViewport?.height || innerHeight)
      if (dialog) {
        const r = dialog.getBoundingClientRect()
        if (r.left < 0 || r.right > innerWidth || r.top < viewportTop - 1 || r.bottom > visibleBottom + 1) issues.push({ kind: 'dialog-overflow', x: r.x, right: r.right, top: r.top, bottom: r.bottom, visibleBottom })
        if (dialog.getAttribute('aria-label') === '用户隐私保护指引' && dialog.scrollTop > 1) issues.push({ kind: 'dialog-opens-scrolled', scrollTop: dialog.scrollTop })
      }
      if (native && typeof page !== 'undefined' && page.data.keyboard > 0) for (const dock of native.querySelectorAll('.comment-bar,.publish-footer')) {
        if (dock.getBoundingClientRect().bottom > visibleBottom + 1) issues.push({ kind: 'keyboard-covers-action-bar', class: dock.className })
      }
      const toast = document.querySelector('#native-toast:not([hidden])')
      if (toast) { const r = toast.getBoundingClientRect(); if (r.left < 0 || r.right > innerWidth || toast.scrollWidth > toast.clientWidth + 1) issues.push({ kind: 'toast-overflow' }) }
      const nav = document.querySelector('#native-tabs:not([hidden])')
      if (nav) for (const e of root.querySelectorAll('.floating')) {
        if (e.getBoundingClientRect().bottom > nav.getBoundingClientRect().top) issues.push({ kind: 'floating-over-tabbar' })
      }
      return { issues, controls: controls.length, dialog: !!dialog, sheet: !!mask, fixed, text: root.innerText.slice(0, 180) }
    })
    const result = { name: test.name, role: test.role, width, large, synthetic: test.synthetic, ...metrics }
    all.push(result)
    if (metrics.issues.length) failures.push(result)
    const name = `${test.name}-${width}-${large}`.replace(/[^\w\u4e00-\u9fff.-]/g, '_')
    await p.screenshot({ path: path.join(directory, name + '.png'), fullPage: false })
  }
  // State-only fixtures are marked in the report. They do not assert backend behavior.
  for (const width of [320,390,600,1280]) for (const large of [false,true]) {
    for (const test of cases) {
      if (process.env.BINHE_AUDIT_FILTER && !new RegExp(process.env.BINHE_AUDIT_FILTER).test(test.name)) continue
      if (test.legacy && large) continue
      const p = people[test.role]
      try {
        await p.setViewportSize({ width, height: 844 })
        await p.evaluate(large => localStorage.setItem('binhe.garden.formal.large', JSON.stringify(large)), large)
        await p.goto(base + (test.legacy ? test.route : '/#/' + test.route)); await p.reload()
        if (test.legacy) await p.locator(test.selector).first().waitFor()
        else { await p.locator('#native-page > .page').waitFor(); await ready(p) }
        if (test.setup) { await test.setup(p); await ready(p) }
        if (/dialog|^privacy-|^more-menu-|^house-picker$|^worker-confirm$/.test(test.name)) await p.locator('#native-dialog[open]').waitFor()
        if (test.name === 'worker-sheet') await p.locator('.office-worker-sheet').waitFor()
        await check(p, test, width, large)
      } catch (error) {
        const result = { name: test.name, role: test.role, width, large, error: error.message }
        all.push(result); failures.push(result)
      }
    }
    console.log('CONTROLS MATRIX', width, large, all.length, 'cases', failures.length, 'findings')
    fs.writeFileSync(path.join(directory, 'audit.json'), JSON.stringify({ cases: all, failures, errors }, null, 2))
  }
  console.log('CONTROLS FINDINGS', JSON.stringify(failures.map(r => ({ name: r.name, width: r.width, large: r.large, issues: r.issues, error: r.error }))))
  assert.equal(failures.length, 0, 'See controls/audit.json for layout findings')
  assert.deepEqual(errors, [])
}
