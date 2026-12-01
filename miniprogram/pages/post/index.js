const ui = require('../../lib/ui')
const media = require('../../lib/media')

Page({
  data: { large: false, valid: false, body: '', photos: [], choosing: false, submitting: false, keyboard: 0 },
  onLoad() {
    const demo = ui.store.read()
    this.setData({ large: demo.large, valid: !!demo.members[demo.actor] })
  },
  write(event) { this.setData({ body: event.detail.value }) },
  keyboardChange(event) { this.setData({ keyboard: event.detail.height }) },
  ...media.photoHandlers(3),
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
