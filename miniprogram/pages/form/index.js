const ui = require('../../lib/ui')
const media = require('../../lib/media')
const cloud = require('../../lib/formal')
const { categories } = require('../../lib/activities')
const { recognizeNotice } = require('../../lib/notice-recognition')
const titles = { join: '邀请码加入小区', profile: '编辑资料', repair: '提交公共设施报修', result: '填写维修结果', event: '发起活动', notice: '发布社区通知', task: '发布无偿求助' }
const publicPlaces = ['单元门', '公共楼道', '园区道路', '公共活动区', '其他公共区域']
const issues = ['门禁无法正常关闭', '公共照明不亮', '设施损坏', '其他问题']
const eventPlaces = ['小区活动室', '园区球场', '园区健身区', '其他地点']
const noticeFields = ['startDate', 'startTime', 'endDate', 'endTime', 'impact']

function chooseNoticeFile() {
  return new Promise((resolve, reject) => wx.chooseMessageFile({
    count: 1, type: 'file', extension: ['pdf', 'docx'],
    success: result => resolve(result.tempFiles[0]), fail: reject
  }))
}

function uploadNoticeFile({ url, type }, bytes) {
  const error = new Error('文档上传失败，请重新选择')
  return new Promise((resolve, reject) => wx.request({
    url, method: 'PUT', data: bytes, header: { 'content-type': type }, timeout: 20000,
    success: result => result.statusCode >= 200 && result.statusCode < 300 ? resolve() : reject(error),
    fail: () => reject(error)
  }))
}

function eventCapacity(value) {
  const capacity = Number(value)
  return Number.isInteger(capacity) && capacity >= 1 && capacity <= 100 ? capacity : null
}

Page({
  data: {
    kind: '', large: false, fields: {}, photos: [], choosing: false, submitting: false, keyboard: 0,
    order: null, group: null, availableSlots: null, today: '', address: '', valid: false, loading: true, error: '', retrySubmission: false, residentTask: false,
    publicPlaces, issues, eventPlaces, eventGroups: categories, placeIndex: 0, issueIndex: 0, noteLimit: 160,
    document: null, documentBusy: false, documentMessage: '', noticeRecognition: ''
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
      if (kind === 'notice') {
        this.noticeManualFields = new Set()
        this.noticeDocumentText = ''
        this.noticeImportedBody = ''
      }
      this.setData({ fields, order, group, availableSlots: null, today, address: account.address || '', valid: true, residentTask })
    } catch (error) { this.setData({ valid: false, error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  input(event) {
    const key = event.currentTarget.dataset.key
    if (!(key in this.data.fields)) return
    const { value } = event.detail
    if (this.data.kind === 'notice') {
      if (noticeFields.includes(key)) this.noticeManualFields.add(key)
      if (key === 'body') this.noticeImportedBody = ''
    }
    const updates = { ['fields.' + key]: value }
    if (this.data.kind === 'event' && key === 'capacity') {
      const capacity = eventCapacity(value)
      updates.availableSlots = capacity === null ? null : capacity - 1
    }
    this.setData(updates)
    if (this.data.kind === 'notice' && (key === 'body' || noticeFields.includes(key))) this.fillNoticeFields()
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
    const noteLimit = issues[issueIndex] === '其他问题' ? 160 : 159 - issues[issueIndex].length
    this.setData({ issueIndex, noteLimit, 'fields.issue': issues[issueIndex] })
  },
  pickOutcome(event) { this.setData({ 'fields.outcome': event.currentTarget.dataset.value, 'fields.body': '' }) },
  pickNoticeKind(event) {
    this.setData({ 'fields.noticeKind': event.currentTarget.dataset.value })
    this.fillNoticeFields()
  },
  pickNoticeStartDate(event) {
    const startDate = event.detail.value
    const { startDate: previousStart, endDate } = this.data.fields
    const updates = { 'fields.startDate': startDate }
    this.noticeManualFields.add('startDate')
    if (!this.noticeManualFields.has('endDate') && (endDate === previousStart || endDate < startDate)) {
      updates['fields.endDate'] = startDate
      this.noticeManualFields.add('endDate')
    }
    this.setData(updates)
    this.fillNoticeFields()
  },
  fillNoticeFields() {
    const { fields, today } = this.data
    if (fields.noticeKind !== 'maintenance') return
    const body = recognizeNotice(fields.body, today)
    const attachment = recognizeNotice(this.noticeDocumentText, today)
    const time = body.startDate ? body : attachment
    const recognized = { ...time, impact: body.impact || attachment.impact }
    const updates = {}
    for (const key of noticeFields) {
      if (!this.noticeManualFields.has(key)) updates['fields.' + key] = recognized[key] || ''
    }
    const hasRecognition = noticeFields.some(key => updates['fields.' + key])
    const complete = noticeFields.every(key => (updates['fields.' + key] ?? fields[key]).trim())
    if (complete && hasRecognition) updates.noticeRecognition = '已填入识别到的信息，可直接修改。'
    else if (hasRecognition) updates.noticeRecognition = '已填入部分信息，请补齐空白字段。'
    else updates.noticeRecognition = ''
    this.setData(updates)
  },
  async addNoticeDocument() {
    if (this.data.documentBusy || this.data.submitting || this.data.document) return
    this.setData({ documentBusy: true, documentMessage: '' })
    try {
      const file = await chooseNoticeFile()
      if (!file) return
      if (!/\.(pdf|docx)$/i.test(file.name)) throw new Error('请选择 PDF 或 Word（.docx）文档')
      if (file.size > 2 * 1024 * 1024) throw new Error('文档最大为 2 MB')
      const bytes = wx.getFileSystemManager().readFileSync(file.path)
      this.setData({ documentMessage: '正在上传并读取文档…' })
      const input = { id: cloud.requestId(), name: file.name }
      const upload = await cloud.call('noticeDocumentUpload', input)
      await uploadNoticeFile(upload, bytes)
      const { text, document } = await cloud.call('noticeDocumentRead', input)
      this.noticeDocumentText = text
      const updates = { document, documentMessage: '' }
      if (!text) updates.documentMessage = '未读取到可识别的文字，仍可作为附件发布。'
      else if (!this.data.fields.body.trim()) {
        if (text.length <= 500) {
          updates['fields.body'] = text
          this.noticeImportedBody = text
        } else updates.documentMessage = '文档正文超过 500 字，请填写通知摘要。'
      }
      this.setData(updates)
      this.fillNoticeFields()
    } catch (error) {
      const cancelled = /cancel/i.test(error.errMsg || '')
      this.setData({ documentMessage: cancelled ? '' : error.message || '无法读取文档，请重新选择' })
    } finally { this.setData({ documentBusy: false }) }
  },
  removeNoticeDocument() {
    if (this.data.documentBusy || this.data.submitting) return
    const updates = { document: null, documentMessage: '' }
    if (this.noticeImportedBody === this.data.fields.body) updates['fields.body'] = ''
    this.noticeImportedBody = ''
    this.noticeDocumentText = ''
    this.setData(updates)
    this.fillNoticeFields()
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
    if (this.data.submitting || this.data.choosing || this.data.documentBusy || !this.data.valid || this.data.retrySubmission) return
    const { kind, order, fields, photos } = this.data
    const values = { ...fields }
    const invalid = (field, title) => this.data.mobileWeb ? wx.showToast({title, field, icon:'none'}) : ui.notice(title)
    if (this.data.mobileWeb && kind === 'result' && !fields.body.trim()) return invalid('body',fields.outcome === 'fixed' ? '请填写维修说明' : '请填写未修好原因')
    if (this.data.mobileWeb && kind === 'profile' && fields.phone.trim() && !/^1\d{10}$/.test(fields.phone.trim())) return invalid('phone','请填写有效的 11 位手机号')
    if (kind === 'profile' && !fields.name.trim()) { invalid('name','请输入昵称'); return }
    if (kind === 'repair') {
      values.place = fields.place === '其他公共区域' ? fields.customPlace
        : [fields.place, fields.customPlace].filter(Boolean).join(' · ')
      values.body = fields.issue === '其他问题' ? fields.customIssue : fields.issue
      if (this.data.mobileWeb) {
        if (fields.customIssue.length > this.data.noteLimit) return invalid('customIssue','补充说明请缩短至 ' + this.data.noteLimit + ' 字以内')
        if (fields.issue === '其他问题' && !fields.customIssue.trim()) return invalid('customIssue','请填写故障说明')
        if (fields.issue !== '其他问题' && fields.customIssue.trim()) values.body += '：' + fields.customIssue.trim()
      }
      if (!fields.place || !fields.issue) { invalid(fields.place ? 'issue' : 'place','请选择故障位置和类型'); return }
      if (!fields.customPlace.trim()) { invalid('customPlace','请填写故障的具体位置'); return }
      if (values.place.length > 60) { invalid('customPlace','故障位置最多 60 字'); return }
    }
    if (kind === 'result') values.id = order.id
    if (kind === 'task') {
      const phone = fields.phone.trim()
      if (!fields.title.trim() || !fields.body.trim()) { invalid(fields.title.trim() ? 'body' : 'title','请填写求助标题和说明'); return }
      if (phone && (!/^1\d{10}$/.test(phone) || !fields.phoneConsent)) {
        if (this.data.mobileWeb) {
          if (!/^1\d{10}$/.test(phone)) return invalid('phone','请填写有效的 11 位手机号')
          return invalid('phoneConsent','请开启电话共享，或清空选填的手机号')
        }
        ui.notice('请填写有效手机号并同意共享')
        return
      }
      values.phone = phone
      values.consent = fields.phoneConsent
    }
    if (kind === 'notice') {
      if (!fields.title.trim() || !fields.body.trim()) { invalid(fields.title.trim() ? 'body' : 'title','请填写通知标题和正文'); return }
      if (fields.noticeKind === 'maintenance') {
        const { startDate, startTime, endDate, endTime } = fields
        if (!startDate || !startTime || !endDate || !endTime || !fields.impact.trim()) {
          invalid(noticeFields.find(key=>!fields[key].trim()),'请选择检修起止时间并填写影响范围')
          return
        }
        if (endDate + endTime <= startDate + startTime) {
          invalid('endTime','结束时间须晚于开始时间')
          return
        }
      }
      if (fields.autoExpiry) {
        if (!fields.expiryDate || !fields.expiryTime) {
          invalid(fields.expiryDate ? 'expiryTime' : 'expiryDate','请选择下架日期和时间')
          return
        }
      } else {
        delete values.expiryDate
        delete values.expiryTime
      }
      values.kind = fields.noticeKind
      if (this.data.document) values.document = this.data.document
    }
    if (kind === 'event') {
      const group = this.data.group
      const place = fields.place === '其他地点' ? fields.customPlace.trim() : fields.place
      const capacity = eventCapacity(fields.capacity)
      if (!group) { invalid('group','请选择兴趣小组'); return }
      if (!fields.title.trim() || !place) { invalid(!fields.title.trim() ? 'title' : fields.place ? 'customPlace' : 'place','请填写活动名称和地点'); return }
      if (!fields.date || !fields.clock) { invalid(fields.date ? 'clock' : 'date','请选择活动日期和时间'); return }
      if (capacity === null) { invalid('capacity','总名额应为 1 至 100 的整数'); return }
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
