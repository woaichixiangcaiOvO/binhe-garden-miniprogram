const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const filters = {
  office: [{ key: 'waiting', title: '待受理' }, { key: 'assigned', title: '已派单' }],
  worker: [{ key: 'assigned', title: '已派单' }, { key: 'working', title: '维修中' }, { key: 'repaired', title: '待确认' }]
}
Page({
  data: { large: false, role: '', filter: '', filters: [], orders: [], residentSections: [], loading: true, error: '' },
  onShow() { this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const account = await cloud.call('session')
      if (account.role === 'guest') {
        this.setData({ role: 'guest', orders: [] })
        return
      }
      const { role, orders } = await cloud.call('repairs')
      const options = filters[role] || []
      const filter = options.some(option => option.key === this.data.filter) ? this.data.filter : options[0]?.key || ''
      this.orders = orders.map(ui.toRepair)
      this.setData({ role, filters: options, filter })
      this.applyFilter()
      ui.setTitle({ office: '受理与派单', worker: '分配给我的维修', resident: '公共设施报修' }[role])
    } catch (error) { this.setData({ orders: [], error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  applyFilter() {
    const { role, filter } = this.data
    if (role === 'resident') {
      const pending = { title: '待你处理', orders: [] }
      const other = { title: '其他工单', orders: [] }
      for (const order of this.orders) {
        const section = order.state === 'repaired' ? pending : other
        section.orders.push(order)
      }
      this.setData({ orders: this.orders, residentSections: [pending, other].filter(section => section.orders.length) })
      return
    }
    const orders = this.orders.filter(order => {
      if (role === 'office') return filter === 'waiting' ? order.state === 'waiting' : order.state !== 'waiting'
      return role !== 'worker' || order.state === filter
    })
    this.setData({ orders })
  },
  filter(event) { this.setData({ filter: event.currentTarget.dataset.key }); this.applyFilter() },
  viewOrder(event) { ui.open('repair-detail', { id: event.currentTarget.dataset.id }) },
  start() { ui.form(this.data.role === 'guest' ? 'join' : 'repair') },
  previewPhotos(event) { const { photos, src } = event.currentTarget.dataset; ui.preview(photos, src) }
})
