const ui = require('../../lib/ui')
const media = require('../../lib/media')
const cloud = require('../../lib/formal')

Page({
  data: { large: false, loading: true, valid: false, error: '', body: '', photos: [], choosing: false, submitting: false, keyboard: 0 },
  onLoad() { return this.load() },
  async load() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const { role } = await cloud.call('session')
      this.setData({ valid: role === 'resident' })
    } catch (error) { this.setData({ error: error.message || '暂时无法连接社区服务' }) }
    finally { this.setData({ loading: false }) }
  },
  write(event) { this.setData({ body: event.detail.value }) },
  keyboardChange(event) { this.setData({ keyboard: event.detail.height }) },
  ...media.photoHandlers(3),
  async publish() {
    if (!this.data.valid || this.data.submitting || this.data.choosing) return
    const body = this.data.body.trim()
    const photos = this.data.photos.slice()
    if (!body) { ui.notice('请先填写正文'); return }
    const content = JSON.stringify([body,photos])
    if (this.pending?.content !== content) this.pending = { content, requestId: cloud.requestId(), keys: [] }
    const { requestId, keys } = this.pending
    this.setData({ submitting: true })
    wx.hideKeyboard()
    try {
      for (let slot = keys.length; slot < photos.length; slot++) {
        const photo = await cloud.photoData([photos[slot]])
        keys.push(await cloud.call('postPhotoUpload', { requestId, slot, photo }))
      }
      await cloud.call('postCreate', { body, requestId, photoKeys: keys })
      ui.notice('动态已提交审核', 'success')
      wx.navigateBack({ fail() { wx.switchTab({ url: '/pages/neighbors/index' }) } })
    } catch (error) {
      if (error.message === '图片尚未上传完成，请重试') keys.length = 0
      this.setData({ submitting: false })
      ui.notice(error.message || '发表失败，请重试')
    }
  }
})
