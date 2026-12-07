const ui = require('../../../lib/ui')
const cloud = require('../../../lib/formal')
const { aidSummary } = require('../../../lib/neighborhood')

Page({
  data: { large: false, loading: true, error: '', restricted: false, sections: [] },
  onShow() { return this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    const request = (this.recordsRequest || 0) + 1
    this.recordsRequest = request
    this.setData({ large: cloud.large(), loading: true, error: '', restricted: false })
    try {
      const { role } = await cloud.call('session')
      if (this.recordsRequest !== request) return
      if (role !== 'resident') {
        this.setData({ restricted: true, sections: [] })
        return
      }
      const rows = await cloud.call('aidBoard', { mine: true })
      if (this.recordsRequest !== request) return
      const pending = { title: '待我处理', highlight: true, items: [] }
      const other = { title: '其他记录', highlight: false, items: [] }
      for (const row of rows) {
        const task = aidSummary(row)
        task.time = task.time.replace(/^(\d{2})-(\d{2})/, (_, month, day) => `${Number(month)}月${Number(day)}日`)
        if (task.status === 'published' && task.own && task.state === 'review') {
          pending.items.push({ ...task, label: '待我确认' })
        } else other.items.push(task)
      }
      this.setData({ sections: [pending, other].filter(section => section.items.length) })
    } catch (error) {
      if (this.recordsRequest === request) this.setData({ error: error.message || '暂时无法加载互助记录' })
    } finally {
      if (this.recordsRequest === request) this.setData({ loading: false })
    }
  },
  openAid(event) { ui.open('aid', { id: event.currentTarget.dataset.id }) }
})
