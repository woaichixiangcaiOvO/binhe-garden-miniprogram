const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const activities = require('../../lib/activities')
const services = [
  { key: 'repairs', name: '公共设施报修', icon: '/assets/service-repair.png', art: '/assets/plants-aid.jpg' },
  { key: 'aid', name: '找邻居帮忙', icon: '/assets/service-help.png', art: '/assets/plants-notices.jpg' },
  { key: 'notices', name: '社区通知', icon: '/assets/service-notices.png', art: '/assets/plants-aid.jpg' },
  { key: 'map', name: '社区设施地图', icon: '/assets/service-map.png', art: '/assets/river-footer.jpg' }
]
Page({
  data: { large: false, latest: null, current: null, activity: null, role: '', services, repairLabel: services[0].name },
  onShow() {
    this.setData({ large: cloud.large() })
    return this.refresh()
  },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    const request = (this.homeRequest || 0) + 1
    this.homeRequest = request
    try {
      const { latest, current, role, activity } = await cloud.call('home')
      if (this.homeRequest !== request) return
      this.setData({
        latest, current: current && ui.toRepair(current), role,
        activity: activity ? activities.present(activity) : null,
        repairLabel: { office: '受理与派单', worker: '我的维修任务' }[role] || services[0].name
      })
    } catch {
      if (this.homeRequest === request) {
        this.setData({ latest: null, current: null, activity: null, role: '', repairLabel: services[0].name })
      }
    }
  },
  navigate(event) {
    const page = event.currentTarget.dataset.page
    if (['repairs', 'activities', 'notices', 'map'].includes(page)) ui.open(page)
    else cloud.inDevelopment()
  },
  showCurrent() { if (this.data.current) ui.open('repair-detail', { id: this.data.current.id }) }
})
