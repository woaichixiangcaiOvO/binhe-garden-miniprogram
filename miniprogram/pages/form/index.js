const ui = require('../../lib/ui')
const media = require('../../lib/media')
const cloud = require('../../lib/formal')
const titles = { join: '邀请码加入小区', profile: '个人资料', repair: '提交公共设施报修', result: '填写维修结果' }
const publicPlaces = ['单元门', '公共楼道', '园区道路', '公共活动区', '其他公共区域']
const issues = ['门禁无法正常关闭', '公共照明不亮', '设施损坏', '其他问题']

Page({
  data: {
    kind: '', large: false, fields: {}, photos: [], choosing: false, submitting: false, keyboard: 0,
    order: null, address: '', valid: false, loading: true, error: '', publicPlaces, issues, placeIndex: 0, issueIndex: 0
  },
  onLoad(query) {
    this.query = query
    ui.setTitle(titles[query.kind] || '社区服务')
    this.load()
  },
  async load() {
    const { kind, id } = this.query
    this.setData({ loading: true, error: '', kind, large: cloud.large() })
    try {
      if (!titles[kind]) throw new Error('当前功能暂未开放')
      const account = await cloud.call('session')
      const permitted = kind === 'join' ? account.role === 'guest'
        : kind === 'result' ? account.role === 'worker' : account.role === 'resident'
      if (!permitted) throw new Error('当前账号无法执行此操作')
      let order = null
      if (kind === 'result') {
        order = (await cloud.call('repair', { id: Number(id) })).order
        if (order.state !== 'working') throw new Error('当前工单无法填写维修结果')
      }
      const fields = {
        body: '', phone: '', name: '', code: '', place: '', customPlace: '', issue: '', customIssue: '', outcome: 'fixed'
      }
      if (kind === 'profile') { fields.name = account.name; fields.phone = account.phone || '' }
      this.setData({ fields, order, address: account.address || '', valid: true })
    } catch (error) { this.setData({ valid: false, error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  input(event) {
    const key = event.currentTarget.dataset.key
    if (key in this.data.fields) this.setData({ ['fields.' + key]: event.detail.value })
  },
  pickPlace(event) {
    const placeIndex = Number(event.detail.value)
    this.setData({ placeIndex, 'fields.place': publicPlaces[placeIndex] })
  },
  pickIssue(event) {
    const issueIndex = Number(event.detail.value)
    this.setData({ issueIndex, 'fields.issue': issues[issueIndex] })
  },
  pickOutcome(event) { this.setData({ 'fields.outcome': event.currentTarget.dataset.value, 'fields.body': '' }) },
  keyboardChange(event) { this.setData({ keyboard: event.detail.height }) },
  ...media.photoHandlers(1),
  async save() {
    if (this.data.submitting || this.data.choosing || !this.data.valid) return
    const { kind, order, fields, photos } = this.data
    const values = { ...fields }
    if (kind === 'repair') {
      values.place = fields.place === '其他公共区域' ? fields.customPlace
        : [fields.place, fields.customPlace].filter(Boolean).join(' · ')
      values.body = fields.issue === '其他问题' ? fields.customIssue : fields.issue
      if (!fields.place || !fields.issue) { ui.notice('请选择故障位置和类型'); return }
      if (!fields.customPlace.trim()) { ui.notice('请填写故障的具体位置'); return }
      if (values.place.length > 60) { ui.notice('故障位置最多 60 字'); return }
    }
    if (kind === 'result') values.id = order.id
    this.setData({ submitting: true })
    try {
      const content = JSON.stringify([values, photos])
      if (this.pending?.content !== content) {
        this.pending = { content, id: cloud.requestId(), photo: await cloud.photoData(photos) }
      }
      const id = await cloud.call(kind === 'repair' ? 'create' : kind,
        { ...values, photo: this.pending.photo, requestId: this.pending.id })
      wx.hideKeyboard()
      ui.notice(kind === 'join' ? '已加入社区' : kind === 'profile' ? '资料已保存' : '已提交', 'success')
      const fail = () => wx.switchTab({ url: '/pages/home/index' })
      if (kind === 'repair') wx.redirectTo({ url: '/pages/repair-detail/index?id=' + id, fail })
      else if (kind === 'result' && fields.outcome === 'unfixed') {
        const pages = getCurrentPages()
        if (pages[pages.length - 3]?.route === 'pages/repairs/index') wx.navigateBack({ delta: 2, fail })
        else wx.switchTab({ url: '/pages/home/index' })
      } else wx.navigateBack({ fail })
    } catch (error) {
      this.setData({ submitting: false })
      ui.notice(error.message || '提交失败，请重试')
    }
  }
})
