const ui = require('../../lib/ui')

const services = [
  { key: 'repairs', name: '公共设施报修', icon: '/assets/service-repair.png', art: '/assets/plants-aid.webp' },
  { key: 'aid', name: '找邻居帮忙', icon: '/assets/service-help.png', art: '/assets/plants-notices.webp' },
  { key: 'notices', name: '社区通知', icon: '/assets/service-notices.png', art: '/assets/plants-aid.webp' },
  { key: 'map', name: '社区设施地图', icon: '/assets/service-map.png', art: '/assets/river-footer.webp' }
]

Page({
  data: { loading: true, large: false, actor: 'guest', latest: null, current: null, services, repairLabel: services[0].name },
  onShow() {
    const demo = ui.store.read()
    const actor = demo.actor
    const repairs = demo.fixes.filter(order => order.owner === actor || (actor === 'office' && order.state === 'waiting') || order.worker === actor)
    const current = repairs.find(order => order.state !== 'closed')
    const repairLabel = { office: '受理与派单', tech: '分配给我的维修' }[actor] || services[0].name
    this.setData({
      loading: false, large: demo.large, actor, latest: demo.notices[0] || null,
      current: current ? ui.toRepair(current) : null, repairLabel
    })
  },
  navigate(event) {
    const page = event.currentTarget.dataset.page
    if (page === 'aid') { ui.neighbor('aid'); return }
    if (page) ui.open(page)
  },
  showCurrent() { if (this.data.current) ui.open('repair-detail', { id: this.data.current.id }) }
})
