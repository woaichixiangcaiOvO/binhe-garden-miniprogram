const ui = require('../../lib/ui')
const media = require('../../lib/media')

const titles = {
  task: '发布无偿求助', event: '发起小组活动', notice: '发布社区通知', join: '邀请码加入小区',
  profile: '个人资料', repair: '提交公共设施报修', result: '填写维修结果'
}
const publicPlaces = ['3幢单元门', '3幢公共楼道', '园区道路', '公共活动区', '其他公共区域']
const issues = ['门禁无法正常关闭', '公共照明不亮', '设施损坏', '其他问题']
const eventPlaces = ['小区活动室', '园区球场', '园区健身区', '其他地点']

Page({
  data: {
    kind: '', large: false, fields: {}, photos: [], choosing: false, submitting: false, keyboard: 0,
    order: null, group: null, address: '', today: '', valid: true,
    publicPlaces, issues, eventPlaces, placeIndex: 0, issueIndex: 0
  },
  onLoad(query) {
    const kind = query.kind
    const demo = ui.store.read()
    const profile = demo.members[demo.actor]
    const group = ui.store.groups.find(item => item.id === query.group) || ui.store.groups[1]
    const order = ui.store.get(demo.fixes, query.id)
    const valid = !!titles[kind] && (
      kind === 'join' ? demo.actor === 'guest' : kind === 'notice' ? demo.actor === 'office'
        : kind === 'result' ? !!order && demo.actor === order.worker && order.state === 'working' : !!profile
    )
    const fields = {
      title: '', body: '', phone: '', name: '', code: '', place: '', customPlace: '', issue: '', customIssue: '',
      date: '', clock: '', capacity: '', outcome: 'fixed'
    }
    if (kind === 'profile' && profile) { fields.name = profile.name; fields.phone = profile.phone }
    this.setData({ kind, large: demo.large, fields, group, order: valid && kind === 'result' ? order : null, valid, address: profile ? profile.address : '', today: ui.store.dateKey() })
    ui.setTitle(titles[kind] || '社区服务')
  },
  input(event) {
    const key = event.currentTarget.dataset.key
    if (key in this.data.fields) this.setData({ [`fields.${key}`]: event.detail.value })
  },
  pickPlace(event) {
    const choices = this.data.kind === 'event' ? eventPlaces : publicPlaces
    const placeIndex = Number(event.detail.value)
    this.setData({ placeIndex, 'fields.place': choices[placeIndex] })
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
    const { kind, group, order, fields } = this.data
    const values = { ...fields }
    if (kind === 'event') {
      values.group = group.id
      if (values.place === '其他地点') values.place = values.customPlace
    }
    if (kind === 'repair') {
      if (values.place === '其他公共区域') values.place = values.customPlace
      values.body = values.issue === '其他问题' ? values.customIssue : values.issue
    }
    if (kind === 'result') values.id = order.id
    this.setData({ submitting: true })
    try {
      const id = await media.submit(this.data.photos, photos => ui.store.save(kind, { ...values, photos }))
      wx.hideKeyboard()
      ui.notice(kind === 'join' ? '已加入小区' : kind === 'profile' ? '资料已保存' : '已提交', 'success')
      const navigationFailed = () => wx.switchTab({ url: '/pages/home/index' })
      if (kind === 'repair') wx.redirectTo({ url: `/pages/repair-detail/index?id=${id}`, fail: navigationFailed })
      else if (kind === 'result' && getCurrentPages().length >= 3 && getCurrentPages().slice(-3)[0].route === 'pages/repairs/index') wx.navigateBack({ delta: 2, fail: navigationFailed })
      else wx.navigateBack({ fail: navigationFailed })
    } catch (error) {
      this.setData({ submitting: false })
      ui.notice(error.message || '提交失败，请重试')
    }
  }
})
