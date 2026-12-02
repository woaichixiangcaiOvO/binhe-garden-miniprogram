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
  async onShow() {
    this.setData({ large: cloud.large() })
    const [summary, upcoming] = await Promise.allSettled([cloud.call('home'), activities.browse()])
    if (summary.status === 'fulfilled') {
      const { latest, current, role } = summary.value
      this.setData({ latest, current: current && ui.toRepair(current), role,
        repairLabel: { office: '受理与派单', worker: '我的维修任务' }[role] || services[0].name })
    } else this.setData({ latest: null, current: null, role: '', repairLabel: services[0].name })
    if (upcoming.status === 'fulfilled') this.setData({ activity: upcoming.value[0] || null })
  },
  navigate(event) {
    const page = event.currentTarget.dataset.page
    if (['repairs', 'activities', 'notices'].includes(page)) ui.open(page)
    else cloud.inDevelopment()
  },
  showCurrent() { if (this.data.current) ui.open('repair-detail', { id: this.data.current.id }) }
})
