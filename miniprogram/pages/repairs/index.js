const ui = require('../../lib/ui')

Page({
  data: { large: false, role: 'resident', filter: '', filters: [], orders: [] },
  onShow() { this.refresh() },
  refresh() {
    const demo = ui.store.read()
    const role = ({ office: 'office', tech: 'worker' })[demo.actor] || 'resident'
    const filters = role === 'office' ? [{ key: 'waiting', title: '待受理' }, { key: 'assigned', title: '已派单' }]
      : role === 'worker' ? [{ key: 'assigned', title: '已派单' }, { key: 'working', title: '维修中' }] : []
    const filter = filters.some(entry => entry.key === this.data.filter) ? this.data.filter : filters.length ? filters[0].key : ''
    const orders = demo.fixes.filter(order => {
      if (role === 'office') return filter === 'waiting' ? order.state === 'waiting' : ['assigned', 'working', 'repaired', 'closed'].includes(order.state)
      if (role === 'worker') return order.worker === demo.actor && order.state === filter
      return order.owner === demo.actor
    }).map(ui.toRepair)
    if (role !== this.data.role || !this.navTitleSet) {
      ui.setTitle({ office: '受理与派单', worker: '分配给我的维修', resident: '公共设施报修' }[role])
      this.navTitleSet = true
    }
    this.setData({ large: demo.large, role, filters, filter, orders })
  },
  filter(event) { this.setData({ filter: event.currentTarget.dataset.key }); this.refresh() },
  viewOrder(event) { ui.open('repair-detail', { id: event.currentTarget.dataset.id }) },
  start() { ui.participate(() => ui.form('repair')) },
  previewPhotos(event) { const { photos, src } = event.currentTarget.dataset; ui.preview(photos, src) }
})
