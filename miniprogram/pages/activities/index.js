const formal = require('../../lib/formal')
const activities = require('../../lib/activities')
Page({
  data: { large: false, current: 'all', filters: [{ id: 'all', name: '全部' }, ...activities.categories], rows: [], items: [], loading: true, error: '' },
  onLoad() { this.refresh() },
  onShow() { this.setData({ large: formal.large() }) },
  async refresh() {
    this.setData({ loading: true, error: '' })
    try { this.setData({ rows: await activities.browse() }); this.filter() }
    catch (error) { this.setData({ error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  select(event) { this.setData({ current: event.currentTarget.dataset.id }); this.filter() },
  filter() {
    const { rows, current } = this.data
    this.setData({ items: current === 'all' ? rows : rows.filter(item => item.category === current) })
  }
})
