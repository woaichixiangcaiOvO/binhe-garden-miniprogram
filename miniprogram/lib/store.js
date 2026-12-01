const KEY = 'binhe.garden.demo.v1'

const roles = {
  guest: '新居民', lin: '林阿姨', chen: '陈叔叔',
  office: '物业服务中心', tech: '周师傅'
}
const invites = { BH030201: '3幢2单元201室', BH050102: '5幢1单元102室' }
const groups = [
  { id: 'badminton', name: '女子羽毛球俱乐部', short: '女子羽毛球', image: '/assets/club-badminton.jpg' },
  { id: 'chess', name: '象棋俱乐部', short: '象棋俱乐部', image: '/assets/club-chess.jpg' },
  { id: 'fitness', name: '邻里健身组', short: '邻里健身组', image: '/assets/club-fitness.jpg' }
]
const facilities = [
  { id: 1, name: '快递站', latitude: 30.19992, longitude: 120.22579 },
  { id: 2, name: '充电桩', latitude: 30.19942, longitude: 120.22517 },
  { id: 3, name: '健身区', latitude: 30.19987, longitude: 120.22512 },
  { id: 4, name: '垃圾投放点', latitude: 30.19954, longitude: 120.22568 },
  { id: 5, name: '非机动车停放点', latitude: 30.19929, longitude: 120.22546 },
  { id: 6, name: '公共洗手间', latitude: 30.20003, longitude: 120.22541 }
]
const status = {
  waiting: '待受理', assigned: '已派单', working: '维修中', repaired: '已修好', closed: '已完成',
  open: '待接单', helping: '进行中', review: '待确认', done: '已完成'
}

function pad(value) { return String(value).padStart(2, '0') }
function stamp(date = new Date()) {
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
function upcoming(days) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return dateKey(date)
}
function initial() {
  return {
    actor: 'guest', large: false, sequence: 100, imageVersion: 2,
    members: {
      lin: { name: roles.lin, address: invites.BH030201, phone: '13800000001', avatar: '/assets/lin.jpg' },
      chen: { name: roles.chen, address: invites.BH050102, phone: '13800000002', avatar: '/assets/chen.jpg' }
    },
    notices: [
      { id: 1, title: '3、4幢供水检修提醒', body: '周三 9:00–11:00\n供水管道检修，请提前做好用水准备。', time: '11-30 09:00', photos: ['/assets/valve.jpg'] },
      { id: 2, title: '周末邻里象棋交流', body: '欢迎居民到活动室交流棋艺。', time: '11-29 16:30', photos: ['/assets/chess-notice.jpg'] },
      { id: 3, title: '公共设施巡检已完成', body: '已完成楼道照明和健身器材巡检。', time: '11-28 10:00', photos: ['/assets/exercise-notice.jpg'] }
    ],
    posts: [
      { id: 4, owner: 'chen', body: '周末一起下棋，新手也欢迎。', time: '今天 09:20', photos: ['/assets/chess-post.jpg'], likes: [], sampleLikes: 8, comments: [{ owner: 'lin', body: '我也来试试！' }] },
      { id: 5, owner: 'lin', body: '楼下的桂花开了，散步时可以顺路看看。', time: '今天 10:05', photos: [], likes: [], sampleLikes: 3, comments: [] }
    ],
    tasks: [
      { id: 6, owner: 'lin', title: '帮忙取一个小包裹', body: '下午路过快递站的话，想请邻居帮忙带一个小包裹。', phone: '13800000001', time: '今天 09:20', state: 'open', helper: '' },
      { id: 7, owner: 'wang', title: '借用一下小推车', body: '搬几盆花，借用半小时。', phone: '13800000003', time: '今天 10:10', state: 'open', helper: '' }
    ],
    fixes: [{
      id: 8, owner: 'lin', place: '3幢单元门', body: '门禁无法正常关闭', photos: [], worker: 'tech', state: 'working',
      steps: [
        { time: '01-20 09:41', text: '居民已提交报修', photos: [] },
        { time: '01-20 10:15', text: '物业已派给周师傅', photos: [] },
        { time: '01-20 10:30', text: '周师傅开始维修', photos: [] }
      ]
    }],
    subscriptions: {},
    events: [
      { id: 9, group: 'chess', owner: 'chen', title: '周末象棋交流', place: '小区活动室', date: upcoming(7), clock: '09:00', capacity: 6, people: ['chen'] },
      { id: 10, group: 'badminton', owner: 'lin', title: '周末邻里羽毛球', place: '园区球场', date: upcoming(6), clock: '16:00', capacity: 6, people: ['lin'] },
      { id: 11, group: 'fitness', owner: 'chen', title: '晨间邻里健身', place: '园区健身区', date: upcoming(5), clock: '08:30', capacity: 8, people: ['chen'] }
    ]
  }
}

function read() {
  const saved = wx.getStorageSync(KEY)
  if (saved) {
    if (saved.imageVersion !== 2) {
      for (const member of Object.values(saved.members)) {
        if (member.avatar) member.avatar = bundledImagePath(member.avatar)
      }
      for (const entry of [...saved.notices, ...saved.posts]) {
        if (entry.photos) entry.photos = entry.photos.map(bundledImagePath)
      }
      saved.imageVersion = 2
    }
    return saved
  }
  const demo = initial()
  wx.setStorageSync(KEY, demo)
  return demo
}
function bundledImagePath(path) { return path.replace(/^(\/assets\/[a-z0-9-]+)\.webp$/, '$1.jpg') }
function check(ok, message) { if (!ok) throw new Error(message) }
function text(value, label, limit) {
  const clean = String(value || '').trim()
  check(clean && clean.length <= limit, `请填写${label}，限${limit}字`)
  return clean
}
function phone(value) {
  const clean = String(value || '').trim()
  check(/^1\d{10}$/.test(clean), '请填写 11 位手机号')
  return clean
}
function change(action) {
  const demo = read()
  const value = action(demo)
  wx.setStorageSync(KEY, demo)
  return value
}
function member(demo) { check(demo.members[demo.actor], '请先使用居民身份登记') }
function property(demo) { check(demo.actor === 'office', '请切换到物业演示身份') }
function get(list, id) { return list.find(entry => entry.id === Number(id)) }
function requireItem(list, id) {
  const entry = get(list, id)
  check(entry, '这条记录已找不到')
  return entry
}
function name(demo, owner) { return (demo.members[owner] || {}).name || roles[owner] || '王叔叔' }
function avatar(demo, owner) { return (demo.members[owner] || {}).avatar || (owner === 'wang' ? '/assets/wang.jpg' : '/assets/guest.jpg') }
function toggle(list, value) { return list.includes(value) ? list.filter(item => item !== value) : [...list, value] }
function photos(value) { return Array.isArray(value) ? value.filter(path => typeof path === 'string' && path).slice(0, 3) : [] }

function save(kind, fields) {
  return change(demo => {
    const actor = demo.actor
    if (kind === 'join') {
      check(actor === 'guest', '请切换到新居民身份')
      const address = invites[String(fields.code || '').trim().toUpperCase()]
      check(address, '邀请码有误，请核对后重试')
      const id = `resident${++demo.sequence}`
      demo.members[id] = { name: text(fields.name, '居民昵称', 16), phone: phone(fields.phone), address }
      demo.actor = id
      return id
    }
    if (kind === 'profile') {
      member(demo)
      Object.assign(demo.members[actor], { name: text(fields.name, '居民昵称', 16), phone: phone(fields.phone) })
      return actor
    }
    if (kind === 'result') return finishRepair(demo, fields)
    if (kind === 'notice') property(demo)
    else member(demo)
    const id = ++demo.sequence
    const time = stamp()
    const owner = actor
    if (kind === 'notice') {
      demo.notices.unshift({ id, title: text(fields.title, '通知标题', 50), body: text(fields.body, '通知内容', 500), photos: photos(fields.photos), time })
    } else if (kind === 'post') {
      demo.posts.unshift({ id, owner, body: text(fields.body, '正文', 300), photos: photos(fields.photos), time, likes: [], comments: [] })
    } else if (kind === 'task') {
      demo.tasks.unshift({ id, owner, title: text(fields.title, '求助标题', 50), body: text(fields.body, '求助内容', 300), phone: phone(fields.phone), time, state: 'open', helper: '' })
    } else if (kind === 'repair') {
      demo.fixes.unshift({ id, owner, place: text(fields.place, '故障位置', 60), body: text(fields.body, '问题描述', 160), photos: photos(fields.photos), state: 'waiting', worker: '', steps: [{ time, text: '居民已提交报修', photos: [] }] })
    } else if (kind === 'event') {
      const capacity = Number(fields.capacity)
      check(groups.some(group => group.id === fields.group), '请选择小组')
      check(Number.isInteger(capacity) && capacity >= 1 && capacity <= 100, '总名额应为 1 至 100 的整数')
      check(/^\d{4}-\d{2}-\d{2}$/.test(fields.date) && /^\d{2}:\d{2}$/.test(fields.clock), '请选择日期和时间')
      check(eventTime(fields) > Date.now(), '活动时间须晚于现在')
      demo.events.unshift({ id, owner, group: fields.group, title: text(fields.title, '活动名称', 50), place: text(fields.place, '活动地点', 60), date: fields.date, clock: fields.clock, capacity, people: [owner] })
    } else throw new Error('此操作暂不可用')
    return id
  })
}

function eventTime(event) { return new Date(`${event.date}T${event.clock}:00`).getTime() }
function canReadRepair(demo, order) {
  return !!order && (demo.actor === order.owner || demo.actor === 'office' || demo.actor === order.worker)
}
function repairStep(order, summary, attachments = []) {
  order.steps.push({ time: stamp(), text: summary, photos: attachments })
}
function finishRepair(demo, fields) {
  const order = requireItem(demo.fixes, fields.id)
  check(demo.actor === order.worker && order.state === 'working', '仅负责维修的人员可提交维修结果')
  check(fields.outcome === 'fixed' || fields.outcome === 'unfixed', '请选择维修结果')
  const fixed = fields.outcome === 'fixed'
  const note = text(fields.body, fixed ? '维修说明' : '未修好原因', 160)
  const attachments = photos(fields.photos)
  order.state = fixed ? 'repaired' : 'waiting'
  if (!fixed) order.worker = ''
  repairStep(order, `${fixed ? '维修结果' : '未修好，已退回物业'}：${note}`, attachments)
  return order.id
}
function actRepair(demo, id, action) {
  const order = requireItem(demo.fixes, id)
  if (action === 'assign') {
    property(demo)
    check(order.state === 'waiting', '工单已经处理，请刷新')
    order.worker = 'tech'
    order.state = 'assigned'
    repairStep(order, '物业已派给周师傅')
  } else if (action === 'start') {
    check(demo.actor === order.worker && order.state === 'assigned', '仅受指派的维修人员可开始维修')
    order.state = 'working'
    repairStep(order, '周师傅开始维修')
  } else {
    check(demo.actor === order.owner && order.state === 'repaired', '仅提交报修的住户可确认维修结果')
    check(action === 'confirm' || action === 'reopen', '操作无效')
    const confirmed = action === 'confirm'
    order.state = confirmed ? 'closed' : 'waiting'
    if (!confirmed) order.worker = ''
    repairStep(order, confirmed ? '住户已确认完成' : '住户反馈仍有问题，请物业重新受理')
  }
  return order.id
}

function actTask(demo, id, action) {
  const task = requireItem(demo.tasks, id)
  const actor = demo.actor
  if (action === 'take') {
    check(task.state === 'open' && actor !== task.owner, '当前不能接单')
    task.helper = actor
    task.state = 'helping'
  } else if (action === 'giveup' || action === 'done') {
    check(task.helper === actor && task.state === 'helping', '仅当前接单人可操作')
    task.state = action === 'giveup' ? 'open' : 'review'
    if (action === 'giveup') task.helper = ''
    else task.helpedAt = stamp()
  } else if (action === 'confirm') {
    check(task.owner === actor && task.state === 'review', '仅发布者可确认完成')
    task.state = 'done'
    task.completedAt = stamp()
  } else {
    check(task.owner === actor && task.state === 'done' && !task.thanks, '当前不能重复答谢')
    check(['发一句谢谢', '模拟答谢 5 元', '模拟答谢 10 元'].includes(action), '答谢选项无效')
    task.thanks = action
  }
  return task.id
}
function taskPhone(demo, id) {
  const task = requireItem(demo.tasks, id)
  check(task.helper === demo.actor && ['helping', 'review'].includes(task.state), '仅当前接单人可以查看联系方式')
  return task.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')
}
function act(kind, id, value) {
  return change(demo => {
    const actor = demo.actor
    if (kind === 'switch') {
      check(Object.prototype.hasOwnProperty.call(roles, value) || demo.members[value], '身份无效')
      demo.actor = value
      return value
    }
    if (kind === 'large') { demo.large = value; return value }
    if (kind === 'repair') return actRepair(demo, id, value)
    member(demo)
    if (kind === 'task') return actTask(demo, id, value)
    if (kind === 'like' || kind === 'comment') {
      const post = requireItem(demo.posts, id)
      if (kind === 'like') post.likes = toggle(post.likes, actor)
      else post.comments.push({ owner: actor, body: text(value, '评论', 160) })
      return post.id
    }
    if (kind === 'group') {
      check(groups.some(group => group.id === value), '小组不存在')
      demo.subscriptions[actor] = toggle(demo.subscriptions[actor] || [], value)
      return value
    }
    if (kind === 'rsvp') {
      const event = requireItem(demo.events, id)
      const joined = event.people.includes(actor)
      check(event.owner !== actor, '发起人已计入总名额')
      check(joined || event.people.length < event.capacity, '活动已满员')
      check(eventTime(event) > Date.now(), '活动已开始')
      event.people = toggle(event.people, actor)
      return event.id
    }
    throw new Error('此操作暂不可用')
  })
}

module.exports = { KEY, read, save, act, roles, groups, facilities, status, get, name, avatar, dateKey, eventTime, canReadRepair, taskPhone }
