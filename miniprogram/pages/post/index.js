const ui = require('../../lib/ui')
const media = require('../../lib/media')
const actionWidth = 48
const titleClearance = 45

Page({
  data: { large: false, valid: false, body: '', photos: [], choosing: false, submitting: false, top: 24, bar: 44, right: 96, titleCenter: 160, actionWidth },
  onLoad() {
    const demo = ui.store.read()
    const window = wx.getWindowInfo()
    const menu = wx.getMenuButtonBoundingClientRect()
    const top = window.statusBarHeight || 24
    const right = menu && menu.left ? window.windowWidth - menu.left + 12 : 96
    this.setData({
      large: demo.large, valid: !!demo.members[demo.actor], top,
      bar: menu && menu.height ? Math.max(44, menu.height + 2 * Math.max(2, menu.top - top)) : 44,
      right, titleCenter: Math.min(window.windowWidth / 2, window.windowWidth - right - actionWidth - titleClearance)
    })
  },
  write(event) { this.setData({ body: event.detail.value }) },
  ...media.photoHandlers(3),
  back() { wx.navigateBack() },
  async publish() {
    if (!this.data.valid || this.data.submitting || this.data.choosing) return
    if (!this.data.body.trim()) { ui.notice('请先填写正文'); return }
    this.setData({ submitting: true })
    wx.hideKeyboard()
    try {
      await media.submit(this.data.photos, photos => ui.store.save('post', { body: this.data.body, photos }))
      ui.notice('已发表', 'success')
      wx.navigateBack({ fail() { wx.switchTab({ url: '/pages/neighbors/index' }) } })
    } catch (error) {
      this.setData({ submitting: false })
      ui.notice(error.message || '发表失败，请重试')
    }
  }
})
