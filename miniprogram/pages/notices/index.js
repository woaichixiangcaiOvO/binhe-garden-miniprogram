const cloud = require('../../lib/formal')
const ui = require('../../lib/ui')
const noticeExpiry = require('../../lib/notice-expiry')
Page({
  data: { large: false, communityView: false, notices: [], importantNotices: [], otherNotices: [], loading: true, error: '', openingAttachment: 0 },
  onLoad(query) {
    if (query.view === 'community') {
      this.setData({ communityView: true })
      ui.setTitle('社区通知')
    }
  },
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
  showNotices(notices) {
    if (this.data.communityView) {
      this.setData({ notices })
      return
    }
    const importantNotices = []
    const otherNotices = []
    for (const notice of notices) {
      const group = noticeExpiry.isImportant(notice) ? importantNotices : otherNotices
      group.push(notice)
    }
    this.setData({ notices, importantNotices, otherNotices })
  },
  watchNoticeExpiry() {
    clearTimeout(this.noticeTimer)
    if (!this.visible) return
    const now = Date.now()
    const notices = this.data.notices.filter(item => !noticeExpiry.expired(item, now))
    if (notices.length !== this.data.notices.length) this.showNotices(notices)
    this.noticeTimer = noticeExpiry.schedule(notices, () => this.watchNoticeExpiry())
  },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const notices = await cloud.call('notices')
      const now = Date.now()
      this.showNotices(notices.filter(item => !noticeExpiry.expired(item, now)))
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
  },
  async previewDocument(event) {
    if (this.data.openingAttachment) return
    const id = Number(event.currentTarget.dataset.id)
    this.setData({ openingAttachment: id })
    const error = new Error('文档无法打开，请重试')
    try {
      const { url, type } = await cloud.call('noticeDocument', { id })
      const filePath = await new Promise((resolve, reject) => wx.downloadFile({
        url,
        success: result => result.statusCode === 200 ? resolve(result.tempFilePath) : reject(error),
        fail: () => reject(error)
      }))
      await new Promise((resolve, reject) => wx.openDocument({
        filePath, fileType: type, showMenu: true, success: resolve, fail: () => reject(error)
      }))
    } catch (error) {
      ui.notice(error.message || '文档无法打开，请重试')
    } finally { this.setData({ openingAttachment: 0 }) }
  }
})
