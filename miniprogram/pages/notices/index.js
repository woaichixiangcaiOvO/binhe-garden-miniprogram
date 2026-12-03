const cloud = require('../../lib/formal')
const ui = require('../../lib/ui')
Page({
  data: { large: false, notices: [], loading: true, error: '', openingAttachment: 0 },
  onShow() { return this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try { this.setData({ notices: await cloud.call('notices') }) }
    catch (error) { this.setData({ error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  async previewAttachment(event) {
    if (this.data.openingAttachment) return
    const id = Number(event.currentTarget.dataset.id)
    this.setData({ openingAttachment: id })
    try {
      const url = await cloud.call('noticeAttachment', { id })
      wx.previewImage({ urls: [url], fail: () => ui.notice('附件无法打开，请重试') })
    } catch (error) {
      ui.notice(error.message || '附件无法打开，请重试')
    } finally { this.setData({ openingAttachment: 0 }) }
  }
})
