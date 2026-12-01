const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { afterEach, beforeEach, test } = require('node:test')
const root = path.resolve(__dirname, '../miniprogram')

let disk
let operations
let storage
let pages
let app
let copied
let failCopy
let failStorage

beforeEach(() => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'binhe-demo-test-'))
  disk = directory
  operations = []
  storage = new Map()
  pages = []
  app = { globalData: { neighborEntry: null } }
  copied = []
  failCopy = null
  failStorage = false
  global.getApp = () => app
  global.getCurrentPages = () => pages
  global.wx = {
    env: { USER_DATA_PATH: directory },
    getStorageSync(key) { return structuredClone(storage.get(key)) },
    setStorageSync(key, value) {
      if (failStorage) throw new Error('本地存储写入失败')
      storage.set(key, structuredClone(value))
    },
    getFileSystemManager() {
      return {
        copyFile({ srcPath, destPath, success, fail }) {
          if (srcPath === failCopy) { fail(); return }
          fs.copyFileSync(srcPath, destPath)
          copied.push(destPath)
          success()
        },
        unlink({ filePath, complete }) { fs.rmSync(filePath, { force: true }); complete() }
      }
    },
    showToast(options) { operations.push(['toast', options.title]) },
    showModal(options) { operations.push(['modal', options]) },
    showActionSheet(options) { operations.push(['actionSheet', options]) },
    previewImage(options) { operations.push(['preview', options]) },
    navigateTo(options) { operations.push(['push', options.url]) },
    redirectTo(options) { operations.push(['replace', options.url]) },
    navigateBack(options) { operations.push(['back', options?.delta || 1]) },
    switchTab(options) { operations.push(['tab', options.url]) },
    setNavigationBarTitle(options) { operations.push(['title', options.title]) },
    pageScrollTo(options) { operations.push(['scroll', options.scrollTop]) },
    hideKeyboard() {},
    getWindowInfo() { return { windowWidth: 320, windowHeight: 620, statusBarHeight: 24 } },
    getMenuButtonBoundingClientRect() { return { left: 230, top: 28, height: 32 } },
    getNetworkType(options) { options.success({ networkType: 'none' }) },
    onNetworkStatusChange(handler) { operations.push(['watchNetwork', handler]) },
    offNetworkStatusChange(handler) { operations.push(['unwatchNetwork', handler]) }
  }
})

afterEach(() => {
  for (const file of fs.readdirSync(disk)) fs.unlinkSync(path.join(disk, file))
  fs.rmdirSync(disk)
})

const store = require('../miniprogram/lib/store')
const media = require('../miniprogram/lib/media')
function use(id) { store.act('switch', 0, id) }
function usePage(route, query, { start = true } = {}) {
  const file = require.resolve(path.join(root, `${route}.js`))
  let config
  global.Page = definition => { config = definition }
  delete require.cache[file]
  require(file)
  const instance = {
    ...config,
    route,
    data: structuredClone(config.data),
    setData(patch, done) {
      for (const [key, value] of Object.entries(patch)) {
        const segments = key.split('.')
        const final = segments.pop()
        const target = segments.reduce((result, part) => result[part], this.data)
        target[final] = structuredClone(value)
      }
      if (done) done()
    }
  }
  pages.push(instance)
  if (start) {
    instance.onLoad?.(query || {})
    instance.onShow?.()
  }
  return instance
}
function event(data, value) { return { currentTarget: { dataset: data }, detail: { value } } }
function last(kind) { return operations.filter(entry => entry[0] === kind).at(-1)?.[1] }
function acceptModal() { last('modal').success({ confirm: true }) }
function order(id) { return store.get(store.read().fixes, id) }

test('旧版演示数据的随包图片可迁移，住户照片和业务记录保留', () => {
  use('lin')
  const [key, previous] = [...storage.entries()][0]
  delete previous.imageVersion
  previous.members.lin.avatar = '/assets/lin.webp'
  previous.notices[0].photos = ['/assets/valve.webp']
  previous.posts[0].photos = ['/assets/chess-post.webp', 'wxfile://usr/user-photo.webp']
  const restored = store.read()
  assert.equal(restored.actor, 'lin')
  assert.equal(restored.members.lin.avatar, '/assets/lin.jpg')
  assert.deepEqual(restored.notices[0].photos, ['/assets/valve.jpg'])
  assert.deepEqual(restored.posts[0].photos, ['/assets/chess-post.jpg', 'wxfile://usr/user-photo.webp'])
  assert.deepEqual(restored.fixes, previous.fixes)
  store.act('large', 0, true)
  assert.equal(storage.get(key).imageVersion, 2)
})

test('同一个家庭邀请码支持不同居民，本机记住当前身份与大字号', () => {
  assert.throws(() => store.save('join', { code: 'bad', name: '访客', phone: '13800000004' }), /邀请码/)
  const a = store.save('join', { code: 'BH030201', name: '甲', phone: '13800000004' })
  use('guest')
  const b = store.save('join', { code: 'bh030201', name: '乙', phone: '13800000005' })
  assert.notEqual(a, b)
  assert.equal(store.read().members[a].address, store.read().members[b].address)
  store.save('profile', { name: '乙更新', phone: '13800000006' })
  store.act('large', 0, true)
  const home = usePage('pages/home/index')
  const me = usePage('pages/me/index')
  assert.equal(home.data.large, true)
  assert.equal(me.data.actorName, '乙更新')
  assert.equal(me.data.member.phone, '13800000006')
})

test('住户提交后打开同一张报修工单，32 派单详情衔接 33 和 36', async () => {
  use('lin')
  const repairList = usePage('pages/repairs/index')
  repairList.start()
  assert.equal(last('push'), '/pages/form/index?kind=repair')
  const submit = usePage('pages/form/index', { kind: 'repair' })
  submit.pickPlace(event({}, 1))
  submit.pickIssue(event({}, 1))
  assert.equal(submit.data.placeIndex, 1)
  assert.equal(submit.data.issueIndex, 1)
  await Promise.all([submit.save(), submit.save()])
  const id = store.read().fixes[0].id
  assert.equal(store.read().fixes.filter(item => item.place === '3幢公共楼道').length, 1)
  assert.equal(last('replace'), `/pages/repair-detail/index?id=${id}`)
  use('office')
  const list = usePage('pages/repairs/index')
  assert.equal(list.data.filter, 'waiting')
  assert.equal(list.data.orders[0].id, id)
  const dispatch = usePage('pages/repair-detail/index', { id })
  assert.equal(dispatch.data.canAssign, true)
  dispatch.assign()
  acceptModal()
  assert.equal(order(id).worker, 'tech')
  use('tech')
  const list33 = usePage('pages/repairs/index')
  assert.equal(list33.data.orders[0].id, id)
  const detail = usePage('pages/repair-detail/index', { id })
  assert.equal(detail.data.canStart, true)
  detail.start()
  assert.equal(detail.data.canResult, true)
  const result = usePage('pages/form/index', { kind: 'result', id })
  result.pickOutcome(event({ value: 'unfixed' }))
  result.input(event({ key: 'body' }, '配件需要更换'))
  await result.save()
  assert.equal(last('back'), 2)
  assert.equal(order(id).state, 'waiting')
  assert.equal(order(id).worker, '')
  use('lin')
  assert.match(order(id).steps.at(-1).text, /配件需要更换/)
  use('chen')
  assert.equal(usePage('pages/repair-detail/index', { id }).data.order, null)
})

test('未修好和仍有问题分开记录，重派后居民确认完成同一工单', () => {
  use('lin')
  const id = store.save('repair', { place: '园区道路', body: '公共照明不亮' })
  assert.throws(() => store.act('repair', id, 'assign'), /物业/)
  use('office')
  store.act('repair', id, 'assign')
  assert.throws(() => store.act('repair', id, 'assign'), /已经处理/)
  use('tech')
  store.act('repair', id, 'start')
  assert.throws(() => store.save('result', { id, outcome: 'unfixed', body: ' ' }), /未修好原因/)
  store.save('result', { id, outcome: 'unfixed', body: '缺少配件', photos: ['first.jpg'] })
  use('office')
  store.act('repair', id, 'assign')
  use('tech')
  store.act('repair', id, 'start')
  store.save('result', { id, outcome: 'fixed', body: '安装配件', photos: ['fixed.jpg'] })
  use('lin')
  const review = usePage('pages/repair-detail/index', { id })
  assert.equal(review.data.canConfirm, true)
  review.reopen()
  acceptModal()
  assert.equal(order(id).state, 'waiting')
  use('office')
  store.act('repair', id, 'assign')
  use('tech')
  store.act('repair', id, 'start')
  store.save('result', { id, outcome: 'fixed', body: '重新接线' })
  use('lin')
  review.onShow()
  review.confirmRepair()
  acceptModal()
  const finished = order(id)
  assert.equal(finished.state, 'closed')
  assert.equal(finished.id, id)
  assert.equal(finished.steps.length, 12)
  assert.deepEqual(finished.steps.flatMap(step => step.photos), ['first.jpg', 'fixed.jpg'])
})

test('照片复制与记录保存失败可重试，成功后原始字节保留', async () => {
  use('lin')
  const one = path.join(disk, 'photo-1.jpg')
  const two = path.join(disk, 'photo-2.jpg')
  const image = fs.readFileSync(path.join(root, 'assets', 'chess-post.jpg'))
  fs.writeFileSync(one, image)
  fs.writeFileSync(two, image)
  failCopy = two
  await assert.rejects(media.submit([one, two], photos => store.save('post', { body: '模拟失败', photos })), /照片保存失败/)
  assert.equal(fs.existsSync(copied.at(-1)), false)
  failCopy = null
  failStorage = true
  await assert.rejects(media.submit([one], photos => store.save('post', { body: '模拟失败', photos })), /写入失败/)
  assert.equal(fs.existsSync(copied.at(-1)), false)
  failStorage = false
  const id = await media.submit([one], photos => store.save('post', { body: '重试成功', photos }))
  const entry = store.get(store.read().posts, id)
  assert.deepEqual(fs.readFileSync(entry.photos[0]), image)
  assert.equal(store.read().posts.filter(post => post.body === '重试成功').length, 1)
})

test('出图已接到三个小组，报名、满员、取消和发起人占位一致', () => {
  assert.deepEqual(store.groups.map(group => group.id), ['badminton', 'chess', 'fitness'])
  for (const group of store.groups) assert.ok(fs.existsSync(path.join(root, group.image)))
  use('lin')
  const id = store.save('event', { group: 'badminton', title: '园区打球', place: '球场', date: '2099-10-01', clock: '10:00', capacity: 2 })
  assert.throws(() => store.act('rsvp', id), /发起人/)
  use('chen')
  store.act('rsvp', id)
  use('guest')
  const resident = store.save('join', { code: 'BH030201', name: '第三位', phone: '13800000005' })
  assert.throws(() => store.act('rsvp', id), /满员/)
  use('chen')
  store.act('rsvp', id)
  use(resident)
  store.act('rsvp', id)
  app.globalData.neighborEntry = { tab: 'clubs' }
  const club = usePage('pages/neighbors/index')
  club.chooseGroup(event({ id: 'badminton' }))
  assert.equal(club.data.group.id, 'badminton')
  assert.equal(club.data.events[0].remaining, 0)
  assert.equal(club.data.events[0].signedUp, true)
})

test('互助联系方式只对接单人可见，放弃可重新接单且答谢不会重复', () => {
  use('lin')
  const id = store.save('task', { title: '请帮忙取快递', body: '感谢', phone: '13800000008' })
  assert.throws(() => store.act('task', id, 'take'), /不能接单/)
  use('chen')
  assert.throws(() => store.taskPhone(store.read(), id), /接单人/)
  store.act('task', id, 'take')
  assert.equal(store.taskPhone(store.read(), id), '138****0008')
  const detail = usePage('pages/aid/index', { id })
  assert.equal(Object.hasOwn(detail.data.task, 'phone'), false)
  detail.contact()
  assert.match(last('modal').content, /演示号码/)
  acceptModal()
  assert.equal(last('toast'), '已模拟拨打电话')
  store.act('task', id, 'giveup')
  assert.equal(store.get(store.read().tasks, id).state, 'open')
  assert.throws(() => store.taskPhone(store.read(), id), /接单人/)
  store.act('task', id, 'take')
  store.act('task', id, 'done')
  use('lin')
  detail.onShow()
  detail.confirmDone()
  acceptModal()
  last('actionSheet').success({ tapIndex: 1 })
  assert.equal(detail.data.task.thanks, '模拟答谢 5 元')
  assert.throws(() => store.act('task', id, '发一句谢谢'), /重复答谢/)
})

test('04 访客登记提示、窄屏导航、发表及评论与点赞联动', async () => {
  const neighbors = usePage('pages/neighbors/index')
  neighbors.publish()
  assert.equal(last('modal').confirmText, '去登记')
  use('chen')
  store.act('large', 0, true)
  const post = usePage('pages/post/index')
  assert.ok(post.data.titleCenter < 160)
  assert.ok(post.data.bar >= 44)
  assert.ok(post.data.actionWidth >= 44)
  const actionRight = 320 - post.data.right
  assert.ok(actionRight <= 230 - 12)
  assert.ok(actionRight - post.data.actionWidth - post.data.titleCenter >= 40)
  assert.equal(post.data.valid, true)
  await post.publish()
  assert.equal(last('toast'), '请先填写正文')
  post.write(event({}, '今天在园区散步'))
  await Promise.all([post.publish(), post.publish()])
  assert.equal(store.read().posts.filter(entry => entry.body === '今天在园区散步').length, 1)
  neighbors.onShow()
  const { id } = neighbors.data.posts[0]
  neighbors.like(event({ id }))
  assert.equal(neighbors.data.posts[0].liked, true)
  neighbors.startComment(event({ id }))
  neighbors.writeComment(event({}, '真好'))
  neighbors.sendComment()
  assert.equal(neighbors.data.posts[0].comments[0].body, '真好')
  assert.equal(neighbors.data.commentId, 0)
  const bundled = '/assets/chess-post.jpg'
  neighbors.photo(event({ photos: [bundled], src: bundled }))
  assert.equal(neighbors.data.bundledPreview, bundled)
  neighbors.closeBundledPreview()
  assert.equal(neighbors.data.bundledPreview, '')
  const local = 'wxfile://usr/neighborhood.webp'
  neighbors.photo(event({ photos: [local], src: local }))
  assert.deepEqual(last('preview'), { urls: [local], current: local })
})

test('19 地图搜索、选点、断网回退及组件失败后的重试', () => {
  const map = usePage('pages/map/index')
  assert.equal(map.data.markers.length, 6)
  assert.equal(map.data.offline, true)
  map.search(event({}, '健身'))
  assert.equal(map.data.selected.name, '健身区')
  assert.equal(map.data.markers.length, 1)
  assert.match(map.data.markers[0].callout.content, /示意/)
  map.search(event({}, '不存在'))
  assert.deepEqual(map.data.markers, [])
  const networkChanged = last('watchNetwork')
  networkChanged({ isConnected: true })
  assert.equal(map.data.offline, false)
  assert.equal(map.data.query, '不存在')
  map.mapError()
  assert.equal(map.data.mapFailed, true)
  map.clearSearch()
  map.pick(event({ id: 6 }))
  assert.equal(map.data.selected.name, '公共洗手间')
  map.retryMap()
  assert.equal(map.data.mapFailed, false)
  assert.equal(map.data.selected.name, '公共洗手间')
  map.markerTap({ detail: { markerId: 1 } })
  assert.equal(map.data.selected.name, '快递站')
  networkChanged({ isConnected: false })
  assert.equal(map.data.offline, true)
  map.onUnload()
  assert.equal(last('watchNetwork'), last('unwatchNetwork'))
  networkChanged({ isConnected: true })
  assert.equal(map.data.offline, true)
})

test('物业通知发布后在居民页和首页可见，居民不能发布', () => {
  use('lin')
  assert.throws(() => store.save('notice', { title: '检修', body: '提醒' }), /物业/)
  use('office')
  const notice = store.save('notice', { title: '演示检修', body: '请留意', photos: ['/assets/valve.jpg'] })
  use('lin')
  const list = usePage('pages/notices/index')
  const home = usePage('pages/home/index')
  assert.equal(list.data.office, false)
  assert.equal(list.data.notices[0].id, notice)
  assert.equal(home.data.latest.title, '演示检修')
})

test('快速重复打开同一详情只发起一次页面导航，其他页面仍可打开', () => {
  const ui = require('../miniprogram/lib/ui')
  ui.open('repair-detail', { id: 8 })
  ui.open('repair-detail', { id: 8 })
  ui.open('notices')
  assert.deepEqual(operations.filter(entry => entry[0] === 'push'), [['push', '/pages/repair-detail/index?id=8'], ['push', '/pages/notices/index']])
})

test('邻里入口一次更新选中项、横幅和对应列表', () => {
  use('lin')
  const neighbors = usePage('pages/neighbors/index')
  const changes = []
  const setData = neighbors.setData.bind(neighbors)
  neighbors.setData = patch => { changes.push(patch); setData(patch) }

  app.globalData.neighborEntry = { tab: 'aid', mine: true }
  neighbors.onShow()
  assert.equal(changes.length, 1)
  assert.equal(changes[0].tab, 'aid')
  assert.equal(changes[0].banner, '/assets/river-aid.jpg')
  assert.deepEqual(changes[0].tasks.map(task => task.owner), ['lin'])

  neighbors.chooseTab(event({ tab: 'clubs' }))
  neighbors.chooseGroup(event({ id: 'fitness' }))
  assert.equal(changes.length, 3)
  assert.equal(changes[1].banner, '/assets/river-clubs.jpg')
  assert.equal(changes[1].group.id, 'chess')
  assert.equal(changes[2].groupId, 'fitness')
  assert.equal(changes[2].events[0].group, 'fitness')
})

test('10 个已注册页面的事件绑定、模板和静态资源文件齐全', () => {
  const config = require('../miniprogram/app.json')
  const list = config.pages
  assert.equal(list.length, 10)
  for (const item of config.tabBar.list) {
    assert.ok(list.includes(item.pagePath))
    for (const key of ['iconPath', 'selectedIconPath']) assert.ok(fs.existsSync(path.join(root, item[key])))
  }
  for (const route of list) {
    assert.ok(fs.existsSync(path.join(root, `${route}.json`)), `${route} 缺少原生页面配置`)
    const instance = usePage(route, { kind: 'join', id: 8 })
    const file = path.join(root, `${route}.wxml`)
    const source = fs.readFileSync(file, 'utf8')
    const templates = [...source.matchAll(/<import src="([^"]+)"/g)].map(match => fs.readFileSync(path.resolve(path.dirname(file), match[1]), 'utf8'))
    for (const match of [source, ...templates].join('\n').matchAll(/\b(?:bind|catch):?[a-z]+="(\w+)"/g)) {
      assert.equal(typeof instance[match[1]], 'function', `${route} / ${match[1]}`)
    }
    for (const match of [source, fs.readFileSync(path.join(root, `${route}.js`), 'utf8'), ...templates].join('\n').matchAll(/\/assets\/[a-z0-9.-]+\.(?:png|gif|webp)/g)) {
      assert.ok(fs.existsSync(path.join(root, match[0])), `${route} / ${match[0]}`)
    }
  }
})

test('微信 WXML 编译器可展开全部 32 个终版状态与 32 号派单详情', {
  skip: !process.env.BINHE_WXML_COMPILED
}, () => {
  const runtime = vm.createContext({ window: {}, console })
  vm.runInContext(fs.readFileSync(process.env.BINHE_WXML_COMPILED, 'utf8'), runtime)
  const checked = []
  function verify(number, page, labels, tag) {
    const render = runtime.$gwx(`./${page.route}.wxml`)
    assert.equal(typeof render, 'function', `${number} 找不到编译模板`)
    const tree = render(page.data)
    const serialized = JSON.stringify(tree)
    for (const label of labels) assert.ok(serialized.includes(label), `${number} 缺少 ${label}`)
    if (tag) assert.ok(serialized.includes(`"tag":"wx-${tag}"`), `${number} 缺少原生 ${tag}`)
    checked.push(number)
  }
  function checkModal(number, kind, labels) {
    const modal = last(kind)
    assert.ok(modal, `${number} 未触发原生交互`)
    for (const label of labels) assert.ok(JSON.stringify(modal).includes(label), `${number} 缺少 ${label}`)
    checked.push(number)
  }

  const initialHome = usePage('pages/home/index', {}, { start: false })
  const firstView = JSON.stringify(runtime.$gwx('./pages/home/index.wxml')(initialHome.data))
  assert.ok(firstView.includes('notice-loading'))
  assert.ok(firstView.includes('钱塘滨和花园'))
  assert.ok(firstView.includes('社区设施地图'))
  assert.ok(!firstView.includes('3、4幢供水检修提醒'))

  use('lin')
  const home = usePage('pages/home/index')
  verify('01', home, ['常用服务', '我正在办', '3、4幢供水检修提醒'])
  store.act('large', 0, true)
  home.onShow()
  verify('02', home, ['page large home', '常用服务', '查看通知'])
  const neighbors = usePage('pages/neighbors/index')
  verify('03', neighbors, ['邻里动态', '周末一起下棋', '/assets/chess-post.jpg'])
  verify('04', usePage('pages/post/index'), ['分享生活', '发表', '添加照片（选填）'], 'textarea')
  neighbors.startComment(event({ id: 4 }))
  verify('05', neighbors, ['写评论', '发送', '我也来试试'], 'input')
  neighbors.chooseTab(event({ tab: 'aid' }))
  verify('07', neighbors, ['全部求助', '我来帮忙', '发布无偿求助'])
  verify('08', usePage('pages/form/index', { kind: 'task' }), ['需要什么帮助', '接单联系电话', '确认提交'], 'textarea')

  use('chen')
  store.act('task', 6, 'take')
  const aid = usePage('pages/aid/index', { id: 6 })
  verify('09', aid, ['查看电话并联系', '已帮完', '无法帮忙'])
  aid.contact()
  checkModal('10', 'modal', ['联系发布者', '138****0001', '拨打电话'])
  store.act('task', 6, 'done')
  use('lin')
  aid.onShow()
  verify('11', aid, ['帮忙记录', '陈叔叔已帮完', '确认完成'])
  aid.confirmDone()
  acceptModal()
  checkModal('12', 'actionSheet', ['发一句谢谢', '模拟答谢 5 元', '模拟答谢 10 元'])
  verify('13', aid, ['已完成', '/assets/aid-complete.gif', '感谢邻居'])

  neighbors.chooseTab(event({ tab: 'clubs' }))
  for (const id of ['chess', 'badminton', 'fitness']) {
    neighbors.chooseGroup(event({ id }))
    verify('14', neighbors, ['发起活动', `club-${id}.jpg`, '名额'])
  }
  verify('15', usePage('pages/form/index', { kind: 'event', group: 'fitness' }), ['邻里健身组', '总名额（含发起人）', '活动日期和时间'], 'picker')
  verify('16', usePage('pages/notices/index'), ['3、4幢供水检修提醒', '/assets/valve.jpg'])
  use('office')
  verify('17', usePage('pages/notices/index'), ['物业服务中心', '发布官方通知'])
  verify('18', usePage('pages/form/index', { kind: 'notice' }), ['通知标题', '添加附件', '确认提交'], 'textarea')
  const map = usePage('pages/map/index')
  const renderMap = runtime.$gwx('./pages/map/index.wxml')
  const offlineMap = JSON.stringify(renderMap(map.data))
  assert.ok(offlineMap.includes('当前无网络'))
  assert.ok(offlineMap.includes('按名称找设施'))
  assert.ok(!offlineMap.includes('"tag":"wx-map"'))
  last('watchNetwork')({ isConnected: true })
  verify('19', map, ['设施位置仅供示意', '搜索设施名称', '公共洗手间'], 'map')
  map.mapError()
  const failedMap = JSON.stringify(renderMap(map.data))
  assert.ok(failedMap.includes('重试地图'))
  assert.ok(failedMap.includes('按名称找设施'))

  use('lin')
  const me = usePage('pages/me/index')
  verify('22', me, ['编辑资料', '我参与的互助', '大字号'], 'switch')
  verify('23', usePage('pages/form/index', { kind: 'profile' }), ['居民昵称', '联系电话', '保存'], 'input')
  use('guest')
  me.onShow()
  verify('24', me, ['未登记', '邀请码加入小区', 'binbin-welcome.jpg'])
  neighbors.publish()
  checkModal('25', 'modal', ['加入钱塘滨和花园', '去登记'])
  verify('26', usePage('pages/form/index', { kind: 'join' }), ['一户一码', 'BH030201', '确认加入'], 'input')
  me.openRoles()
  verify('27', me, ['切换演示身份', '物业服务中心', '周师傅'], 'radio-group')

  use('lin')
  verify('28', usePage('pages/repairs/index'), ['仅受理小区公共设施问题', '报修进度', '我要报修'])
  verify('29', usePage('pages/form/index', { kind: 'repair' }), ['故障在哪里', '遇到了什么问题', '添加照片（选填）'], 'picker')
  const id = store.save('repair', { place: '园区道路', body: '公共照明不亮' })
  use('office')
  verify('31', usePage('pages/repairs/index'), ['待受理', '已派单', '查看工单', '园区道路'])
  const dispatch = usePage('pages/repair-detail/index', { id })
  verify('32', dispatch, ['受理并指派给周师傅', '居民已提交报修'])
  store.act('repair', id, 'assign')
  dispatch.onShow()
  const renderDispatch = runtime.$gwx(`./${dispatch.route}.wxml`)
  const dispatchHistory = JSON.stringify(renderDispatch(dispatch.data))
  assert.equal((dispatchHistory.match(/居民已提交报修/g) || []).length, 1)
  assert.equal((dispatchHistory.match(/公共照明不亮/g) || []).length, 1)
  assert.ok(dispatchHistory.includes('物业已派给周师傅'))
  use('tech')
  verify('33', usePage('pages/repairs/index'), ['已派单', '维修中', '查看任务'])
  verify('34', usePage('pages/repair-detail/index', { id }), ['任务状态', '开始维修'])
  store.act('repair', id, 'start')
  verify('35', usePage('pages/repair-detail/index', { id }), ['周师傅开始维修', '填写维修结果'])
  const result = usePage('pages/form/index', { kind: 'result', id })
  result.pickOutcome(event({ value: 'unfixed' }))
  verify('36', result, ['未修好原因', '维修照片', '提交后由物业跟进处理'], 'textarea')
  result.pickOutcome(event({ value: 'fixed' }))
  verify('36', result, ['维修说明', '提交后由报修住户确认'], 'textarea')
  store.save('result', { id, outcome: 'fixed', body: '重新接线' })
  use('lin')
  verify('30', usePage('pages/repair-detail/index', { id }), ['确认完成', '仍有问题', '重新接线'])
  assert.equal(new Set(checked).size, 33)
})
