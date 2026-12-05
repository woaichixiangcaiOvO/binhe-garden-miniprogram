const ui = require('../../lib/ui')
const media = require('../../lib/media')
const cloud = require('../../lib/formal')
const { categories } = require('../../lib/activities')
const titles = { join: '邀请码加入小区', profile: '编辑资料', repair: '提交公共设施报修', result: '填写维修结果', event: '发起活动', notice: '发布社区通知', task: '发布无偿求助' }
const publicPlaces = ['单元门', '公共楼道', '园区道路', '公共活动区', '其他公共区域']
const issues = ['门禁无法正常关闭', '公共照明不亮', '设施损坏', '其他问题']
const eventPlaces = ['小区活动室', '园区球场', '园区健身区', '其他地点']

function eventCapacity(value) {
  const capacity = Number(value)
  return Number.isInteger(capacity) && capacity >= 1 && capacity <= 100 ? capacity : null
}

Page({
  data: {
    kind: '', large: false, fields: {}, photos: [], choosing: false, submitting: false, keyboard: 0,
    order: null, group: null, availableSlots: null, today: '', address: '', valid: false, loading: true, error: '', retrySubmission: false, residentTask: false,
    publicPlaces, issues, eventPlaces, eventGroups: categories, placeIndex: 0, issueIndex: 0
  },
  onLoad(query) {
    this.query = query
    ui.setTitle(titles[query.kind] || '社区服务')
    return this.load()
  },
  async load() {
    const { kind, id } = this.query
    this.setData({ loading: true, error: '', kind, large: cloud.large() })
    try {
      if (!titles[kind]) throw new Error('当前功能暂未开放')
      const account = await cloud.call('session')
      const requiredRole = { join: 'guest', result: 'worker', notice: 'office' }[kind] || 'resident'
      const permitted = account.role === requiredRole || (kind === 'task' && account.role === 'office')
      if (!permitted) throw new Error('当前账号无法执行此操作')
      let order = null
      if (kind === 'result') {
        order = (await cloud.call('repair', { id: Number(id) })).order
        if (order.state !== 'working') throw new Error('当前工单无法填写维修结果')
      }
      const fields = {
        body: '', phone: '', name: '', code: '', place: '', customPlace: '', issue: '', customIssue: '', outcome: 'fixed',
        title: '', capacity: '', date: '', clock: '', noticeKind: 'maintenance', impact: '',
        startDate: '', startTime: '', endDate: '', endTime: '', autoExpiry: false, expiryDate: '', expiryTime: '', phoneConsent: false
      }
      if (kind === 'profile') { fields.name = account.name; fields.phone = account.phone || '' }
      const group = kind === 'event' ? categories.find(item => item.id === this.query.category) || null : null
      const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10)
      const residentTask = kind === 'task' && account.role === 'resident'
      this.setData({ fields, order, group, availableSlots: null, today, address: account.address || '', valid: true, residentTask })
    } catch (error) { this.setData({ valid: false, error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  input(event) {
    const key = event.currentTarget.dataset.key
    if (!(key in this.data.fields)) return
    const { value } = event.detail
    const updates = { ['fields.' + key]: value }
    if (this.data.kind === 'event' && key === 'capacity') {
      const capacity = eventCapacity(value)
      updates.availableSlots = capacity === null ? null : capacity - 1
    }
    this.setData(updates)
  },
  pickPlace(event) {
    const placeIndex = Number(event.detail.value)
    const choices = this.data.kind === 'event' ? eventPlaces : publicPlaces
    this.setData({ placeIndex, 'fields.place': choices[placeIndex] })
  },
  pickGroup(event) {
    const group = categories.find(item => item.id === event.currentTarget.dataset.id)
    if (group) this.setData({ group })
  },
  pickIssue(event) {
    const issueIndex = Number(event.detail.value)
    this.setData({ issueIndex, 'fields.issue': issues[issueIndex] })
  },
  pickOutcome(event) { this.setData({ 'fields.outcome': event.currentTarget.dataset.value, 'fields.body': '' }) },
  pickNoticeKind(event) { this.setData({ 'fields.noticeKind': event.currentTarget.dataset.value }) },
  pickNoticeStartDate(event) {
    const startDate = event.detail.value
    const { startDate: previousStart, endDate } = this.data.fields
    this.setData({ 'fields.startDate': startDate, 'fields.endDate': endDate === previousStart || endDate < startDate ? startDate : endDate })
  },
  toggleNoticeExpiry(event) {
    const autoExpiry = event.detail.value
    const { noticeKind, endDate, endTime, expiryDate, expiryTime } = this.data.fields
    const fields = { 'fields.autoExpiry': autoExpiry }
    if (autoExpiry && noticeKind === 'maintenance' && !expiryDate && !expiryTime && endDate && endTime
      && Date.parse(endDate + 'T' + endTime + ':00+08:00') > Date.now()) {
      fields['fields.expiryDate'] = endDate
      fields['fields.expiryTime'] = endTime
    }
    this.setData(fields)
  },
  keyboardChange(event) { this.setData({ keyboard: event.detail.height }) },
  shareTaskPhone(event) { this.setData({ 'fields.phoneConsent': event.detail.value }) },
  ...media.photoHandlers(1),
  async save() {
    if (this.data.submitting || this.data.choosing || !this.data.valid || this.data.retrySubmission) return
    const { kind, order, fields, photos } = this.data
    const values = { ...fields }
    if (kind === 'profile' && !fields.name.trim()) { ui.notice('请输入昵称'); return }
    if (kind === 'repair') {
      values.place = fields.place === '其他公共区域' ? fields.customPlace
        : [fields.place, fields.customPlace].filter(Boolean).join(' · ')
      values.body = fields.issue === '其他问题' ? fields.customIssue : fields.issue
      if (!fields.place || !fields.issue) { ui.notice('请选择故障位置和类型'); return }
      if (!fields.customPlace.trim()) { ui.notice('请填写故障的具体位置'); return }
      if (values.place.length > 60) { ui.notice('故障位置最多 60 字'); return }
    }
    if (kind === 'result') values.id = order.id
    if (kind === 'task') {
      const phone = fields.phone.trim()
      if (!fields.title.trim() || !fields.body.trim()) { ui.notice('请填写求助标题和说明'); return }
      if (phone && (!/^1\d{10}$/.test(phone) || !fields.phoneConsent)) {
        ui.notice('请填写有效手机号并同意共享')
        return
      }
      values.phone = phone
      values.consent = fields.phoneConsent
    }
    if (kind === 'notice') {
      if (!fields.title.trim() || !fields.body.trim()) { ui.notice('请填写通知标题和正文'); return }
      if (fields.noticeKind === 'maintenance') {
        const { startDate, startTime, endDate, endTime } = fields
        if (!startDate || !startTime || !endDate || !endTime || !fields.impact.trim()) {
          ui.notice('请选择检修起止时间并填写影响范围')
          return
        }
        if (endDate + endTime <= startDate + startTime) {
          ui.notice('结束时间须晚于开始时间')
          return
        }
      }
      if (fields.autoExpiry) {
        if (!fields.expiryDate || !fields.expiryTime) {
          ui.notice('请选择下架日期和时间')
          return
        }
      } else {
        delete values.expiryDate
        delete values.expiryTime
      }
      values.kind = fields.noticeKind
    }
    if (kind === 'event') {
      const group = this.data.group
      const place = fields.place === '其他地点' ? fields.customPlace.trim() : fields.place
      const capacity = eventCapacity(fields.capacity)
      if (!group) { ui.notice('请选择兴趣小组'); return }
      if (!fields.title.trim() || !place) { ui.notice('请填写活动名称和地点'); return }
      if (!fields.date || !fields.clock) { ui.notice('请选择活动日期和时间'); return }
      if (capacity === null) { ui.notice('总名额应为 1 至 100 的整数'); return }
      Object.assign(values, { category: group.id, place, capacity })
    }
    this.setData({ submitting: true })
    try {
      const content = JSON.stringify([values, photos])
      if (this.pending?.content !== content) {
        const photo = await cloud.photoData(photos)
        this.pending = { content, payload: { ...values, photo, requestId: cloud.requestId() } }
      }
      await this.submitPending(kind)
    } catch (error) { this.failedSubmission(kind, error) }
  },
  async retryPending() {
    if (this.data.submitting || !this.data.retrySubmission || !this.pending) return
    const { kind } = this.data
    this.setData({ submitting: true })
    try { await this.submitPending(kind) }
    catch (error) { this.failedSubmission(kind, error) }
  },
  async submitPending(kind) {
    const action = { repair: 'create', event: 'activityCreate', notice: 'noticePublish', task: 'aidCreate' }[kind] || kind
    const payload = this.pending.payload
    const id = await cloud.call(action, payload)
    this.setData({ retrySubmission: false })
    wx.hideKeyboard()
    const success = { join: '已加入社区', profile: '资料已保存', event: '活动已发起', notice: '通知已发布', task: this.data.residentTask ? '求助已发布' : '求助已提交审核' }[kind] || '已提交'
    ui.notice(success, 'success')
    const fail = () => wx.switchTab({ url: '/pages/home/index' })
    if (kind === 'repair') wx.redirectTo({ url: '/pages/repair-detail/index?id=' + id, fail })
    else if (kind === 'notice') wx.redirectTo({ url: '/pages/notices/index?view=community', fail })
    else if (kind === 'task') wx.redirectTo({ url: '/pages/aid/index?id=' + id, fail })
    else if (kind === 'result' && payload.outcome === 'unfixed') {
      const pages = getCurrentPages()
      if (pages[pages.length - 3]?.route === 'pages/repairs/index') wx.navigateBack({ delta: 2, fail })
      else wx.switchTab({ url: '/pages/home/index' })
    } else wx.navigateBack({ fail })
  },
  failedSubmission(kind, error) {
    const retrySubmission = Boolean(this.pending) && ['repair', 'result'].includes(kind) && error.code === 'RESPONSE_UNCONFIRMED'
    this.setData({ submitting: false, retrySubmission })
    if (!retrySubmission) ui.notice(error.message || '提交失败，请重试')
  }
})
