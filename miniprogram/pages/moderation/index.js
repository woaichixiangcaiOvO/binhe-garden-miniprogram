const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const neighbor = require('../../lib/neighborhood')

Page({
  data: { large: false, tab: 'published', published: [], pending: [], reports: [], loading: true, error: '', busy: false, more: false },
  onLoad(query) { if (query.tab === 'reports') this.setData({ tab: 'reports' }) },
  onShow() { return this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  select(event) {
    const { tab } = event.currentTarget.dataset
    if (tab === this.data.tab || this.data.busy) return
    this.setData({ tab })
    return this.refresh()
  },
  async refresh() {
    const request = {}
    this.refreshRequest = request
    const { tab } = this.data
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      if (tab === 'published') {
        const rows = await cloud.call('publishedPosts')
        if (this.refreshRequest === request) this.setData({ published: rows.map(item => ({ ...item, time: neighbor.localTime(item.created_at) })), more: rows.length === 20 })
      } else {
        const { pending, reports } = await cloud.call('moderationQueue')
        const label = item => ({ ...item, label: neighbor.kinds[item.kind] })
        if (this.refreshRequest === request) this.setData({ pending: pending.map(label), reports: reports.map(label) })
      }
      if (this.refreshRequest === request) this.photoRetries = new Set()
    } catch (error) { if (this.refreshRequest === request) this.setData({ error: error.message || '暂时无法加载，请重试' }) }
    finally { if (this.refreshRequest === request) this.setData({ loading: false }) }
  },
  async morePosts() {
    const { published, busy, more } = this.data
    if (busy || !more || !published.length) return
    const request = this.refreshRequest
    this.setData({ busy: true })
    try {
      const rows = await cloud.call('publishedPosts', { beforeId: published[published.length - 1].id })
      if (this.refreshRequest === request) this.setData({
        published: [...this.data.published, ...rows.map(item => ({ ...item, time: neighbor.localTime(item.created_at) }))],
        more: rows.length === 20
      })
    } catch (error) { ui.notice(error.message || '暂时无法加载更多') }
    finally { this.setData({ busy: false }) }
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
  photoFailed: neighbor.photoFailed,
  hidePost(event) {
    const { id } = event.currentTarget.dataset
    neighbor.enterReason('下架动态', '填写给作者看的下架原因', reason => this.run('hidePost', { id, reason }))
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
