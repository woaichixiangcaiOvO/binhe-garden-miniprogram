const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const activities = require('../../lib/activities')
const noticeExpiry = require('../../lib/notice-expiry')
const { localTime } = require('../../lib/neighborhood')
const services = [
  { key: 'repairs', name: '公共设施报修', icon: '/assets/service-repair.png', art: '/assets/plants-aid.jpg' },
  { key: 'aid', name: '找邻居帮忙', icon: '/assets/service-help.png', art: '/assets/plants-notices.jpg' },
  { key: 'notices', name: '社区通知', icon: '/assets/service-notices.png', art: '/assets/plants-aid.jpg' },
  { key: 'map', name: '社区设施地图', icon: '/assets/service-map.png', art: '/assets/river-footer.jpg' }
]
Page({
  data: { large: false, latest: null, current: null, activity: null, postMessages: [], role: '', services, repairLabel: services[0].name, error: '', loading: false },
  onShow() {
    this.visible = true
    this.watchNoticeExpiry()
    this.setData({ large: cloud.large() })
    return this.refresh()
  },
  onHide() {
    this.visible = false
    clearTimeout(this.noticeTimer)
  },
  onUnload() { this.onHide() },
  watchNoticeExpiry() {
    clearTimeout(this.noticeTimer)
    const { latest } = this.data
    if (!this.visible || !latest) return
    this.noticeTimer = noticeExpiry.schedule([latest], () => {
      if (noticeExpiry.expired(this.data.latest)) {
        this.setData({ latest: null })
        void this.refresh(true)
      } else this.watchNoticeExpiry()
    })
  },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  retry() { if (!this.data.loading) return this.refresh() },
  async refresh(preserveOnError = false) {
    const request = (this.homeRequest || 0) + 1
    this.homeRequest = request
    if (!preserveOnError) this.setData({ loading: true, error: '' })
    try {
      const { latest, current, role, activity, postMessages = [] } = await cloud.call('home')
      if (this.homeRequest !== request) return
      this.setData({
        latest: noticeExpiry.expired(latest) ? null : latest, current: current && ui.toRepair(current), role,
        activity: activity ? activities.present(activity) : null,
        postMessages: postMessages.map(message => ({ ...message, time: message.time ? localTime(message.time) : '' })),
        repairLabel: { office: '受理与派单', worker: '我的维修任务' }[role] || services[0].name
      })
      this.watchNoticeExpiry()
    } catch (error) {
      if (this.homeRequest === request && !preserveOnError) {
        this.setData({ latest: null, current: null, activity: null, postMessages: [], role: '', repairLabel: services[0].name,
          error: error.message || '暂时无法加载社区信息' })
        this.watchNoticeExpiry()
      }
    } finally { if (this.homeRequest === request) this.setData({ loading: false }) }
  },
  navigate(event) {
    const page = event.currentTarget.dataset.page
    if (['repairs', 'activities', 'notices', 'map'].includes(page)) ui.open(page)
    else if (page === 'aid') ui.neighbor('aid')
    else cloud.inDevelopment()
  },
  showCurrent() { if (this.data.current) ui.open('repair-detail', { id: this.data.current.id }) }
})
