const ui = require('../../lib/ui')

Page({
  data: { large: false, actor: 'guest', latest: null, current: null, services: [] },
  onShow() {
    const demo = ui.store.read()
    const actor = demo.actor
    const repairs = demo.fixes.filter(order => order.owner === actor || (actor === 'office' && order.state === 'waiting') || order.worker === actor)
    const current = repairs.find(order => order.state !== 'closed')
    const repairLabel = { office: '受理与派单', tech: '分配给我的维修' }[actor] || '公共设施报修'
    this.setData({
      large: demo.large, actor, latest: demo.notices[0] || null, current: current ? ui.toRepair(current) : null,
      services: [
        { key: 'repairs', name: repairLabel, icon: '/assets/service-repair.png' },
        { key: 'aid', name: '找邻居帮忙', icon: '/assets/service-help.png' },
        { key: 'notices', name: '社区通知', icon: '/assets/service-notices.png' },
        { key: 'map', name: '社区设施地图', icon: '/assets/service-map.png' }
      ]
    })
  },
  navigate(event) {
    const page = event.currentTarget.dataset.page
    if (page === 'aid') { ui.neighbor('aid'); return }
    if (page) ui.open(page)
  },
  showCurrent() { if (this.data.current) ui.open('repair-detail', { id: this.data.current.id }) }
})
