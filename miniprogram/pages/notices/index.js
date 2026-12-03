const cloud = require('../../lib/formal')
const ui = require('../../lib/ui')
const noticeExpiry = require('../../lib/notice-expiry')
Page({
  data: { large: false, notices: [], loading: true, error: '', openingAttachment: 0 },
  onShow() {
    this.visible = true
    this.watchNoticeExpiry()
    return this.refresh()
  },
  onHide() {
    this.visible = false
    clearTimeout(this.noticeTimer)
  },
  onUnload() { this.onHide() },
  watchNoticeExpiry() {
    clearTimeout(this.noticeTimer)
    if (!this.visible) return
    const now = Date.now()
    const notices = this.data.notices.filter(item => !noticeExpiry.expired(item, now))
    if (notices.length !== this.data.notices.length) this.setData({ notices })
    this.noticeTimer = noticeExpiry.schedule(notices, () => this.watchNoticeExpiry())
  },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      this.setData({ notices: await cloud.call('notices') })
      this.watchNoticeExpiry()
    }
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
