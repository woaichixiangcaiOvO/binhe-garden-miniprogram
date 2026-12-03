const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const neighbor = require('../../lib/neighborhood')

Page({
  data: { large: false, tab: 'pending', pending: [], reports: [], loading: true, error: '', busy: false },
  onShow() { return this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  select(event) { this.setData({ tab: event.currentTarget.dataset.tab }) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const { pending, reports } = await cloud.call('moderationQueue')
      const label = item => ({ ...item, label: neighbor.kinds[item.kind] })
      this.setData({ pending: pending.map(label), reports: reports.map(label) })
    } catch (error) { this.setData({ error: error.message || '暂时无法读取审核队列' }) }
    finally { this.setData({ loading: false }) }
  },
  async run(action, data) {
    if (this.data.busy) return
    this.setData({ busy: true })
    try {
      await cloud.call(action, data)
      ui.notice('处理已保存', 'success')
    } catch (error) { ui.notice(error.message || '处理未完成，请重试') }
    finally {
      await this.refresh()
      this.setData({ busy: false })
    }
  },
  photo(event) {
    return neighbor.previewPost(event.currentTarget.dataset.id).catch(error => ui.notice(error.message || '暂无可预览照片'))
  },
  approve(event) {
    const id = event.currentTarget.dataset.id
    ui.confirm('通过审核', '内容将向小区居民公开。请确认文字和图片均适合公开。', () => this.run('moderate', { id, decision: 'published' }), '通过')
  },
  reject(event) {
    const id = event.currentTarget.dataset.id
    neighbor.enterReason('驳回内容', '填写给作者看的原因', reason => this.run('moderate', { id, decision: 'rejected', reason }))
  },
  resolve(event) {
    const { id, decision } = event.currentTarget.dataset
    const label = decision === 'hidden' ? '下架内容' : '保留内容'
    ui.confirm(label, '确认处理这条举报？', () => this.run('resolveReport', { id, decision }), label)
  }
})
