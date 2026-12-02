const formal = require('../../lib/formal')
const activities = require('../../lib/activities')
Page({
  data: { large: false, current: 'all', filters: [{ id: 'all', name: '全部' }, ...activities.categories], rows: [], items: [], loading: true, error: '' },
  onLoad() { this.refresh() },
  onShow() { this.setData({ large: formal.large() }) },
  async refresh() {
    this.setData({ loading: true, error: '' })
    try {
      const rows = await activities.browse()
      this.setData({ rows, items: this.filtered(rows, this.data.current), loading: false })
    } catch (error) {
      this.setData({ error: error.message, loading: false })
    }
  },
  select(event) {
    const current = event.currentTarget.dataset.id
    if (current === this.data.current) return
    this.setData({ current, items: this.filtered(this.data.rows, current) })
  },
  filtered(rows, current) {
    return current === 'all' ? rows : rows.filter(item => item.category === current)
  }
})
