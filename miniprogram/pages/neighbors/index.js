const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const neighbor = require('../../lib/neighborhood')
const banners = { feed: '/assets/river-neighbors.jpg', aid: '/assets/river-aid.jpg' }

Page({
  data: {
    tab: 'feed', large: false, mine: false, role: '', loading: true, error: '',
    banner: banners.feed, posts: [], tasks: [], pending: false, commentId: 0, comment: '', keyboard: 0
  },
  onShow() {
    const app = getApp()
    const entry = app.globalData.neighborEntry
    app.globalData.neighborEntry = null
    if (entry && entry.tab === 'aid') {
      this.setData({ tab: 'aid', mine: entry.mine === true, banner: banners.aid })
      wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    }
    return this.refresh()
  },
  onHide() { if (this.data.commentId && !this.data.pending) this.closeComment() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    const request = (this.boardRequest || 0) + 1
    this.boardRequest = request
    const { tab, mine } = this.data
    this.setData({ large: cloud.large(), loading: tab !== 'clubs', error: '' })
    if (tab === 'clubs') return
    try {
      const { role } = await cloud.call('session')
      if (this.boardRequest !== request) return
      this.setData({ role })
      if (role !== 'resident') return
      const rows = await cloud.call(tab === 'feed' ? 'feed' : 'aidBoard', { mine })
      if (this.boardRequest !== request) return
      if (tab === 'feed') {
        const posts = rows.map(post => ({
          ...post, time: neighbor.localTime(post.created_at), label: neighbor.reviewLabels[post.status],
          comments: post.comments.map(reply => ({ ...reply, label: neighbor.reviewLabels[reply.status] }))
        }))
        this.setData({ posts })
      } else this.setData({ tasks: rows.map(neighbor.aidSummary) })
    } catch (error) {
      if (this.boardRequest === request) this.setData({ error: error.message || '暂时无法加载，请重试' })
    } finally {
      if (this.boardRequest === request) this.setData({ loading: false })
    }
  },
  select(event) {
    const tab = event.currentTarget.dataset.tab
    if (tab === this.data.tab || this.data.pending) return
    if (this.data.commentId) this.closeComment()
    this.setData({ tab, mine: false, banner: banners[tab] || '' })
    return this.refresh()
  },
  filter(event) {
    const mine = event.currentTarget.dataset.mine === 'yes'
    if (mine === this.data.mine) return
    this.setData({ mine })
    return this.refresh()
  },
  activities() { ui.open('activities', { view: 'groups' }) },
  join() { ui.form('join') },
  publish() { ui.open('post') },
  publishAid() { ui.form('task') },
  openAid(event) { ui.open('aid', { id: event.currentTarget.dataset.id }) },
  async run(action, data, after) {
    if (this.data.pending) return
    this.setData({ pending: true })
    try {
      await cloud.call(action, data)
      if (after) after()
      await this.refresh()
    } catch (error) { ui.notice(error.message || '操作失败，请重试') }
    finally { this.setData({ pending: false }) }
  },
  like(event) {
    const id = Number(event.currentTarget.dataset.id)
    const post = this.data.posts.find(item => item.id === id)
    if (post) return this.run('postLike', { id, liked: !post.liked })
  },
  photo(event) {
    return neighbor.previewPost(event.currentTarget.dataset.id).catch(error => ui.notice(error.message || '暂时无法打开图片'))
  },
  startComment(event) {
    this.setData({ commentId: Number(event.currentTarget.dataset.id), comment: '', keyboard: 0 })
    this.commentRequest = null
  },
  closeComment() {
    this.setData({ commentId: 0, comment: '', keyboard: 0 })
    this.commentRequest = null
    wx.hideKeyboard()
  },
  writeComment(event) { this.setData({ comment: event.detail.value }) },
  keyboardChange(event) { this.setData({ keyboard: event.detail.height }) },
  sendComment() {
    const id = this.data.commentId
    const body = this.data.comment.trim()
    if (!id || !body || this.data.pending) return
    if (this.commentRequest?.id !== id || this.commentRequest.body !== body) {
      this.commentRequest = { id, body, requestId: cloud.requestId() }
    }
    return this.run('commentCreate', this.commentRequest, () => {
      this.closeComment()
      ui.notice('评论已提交审核', 'success')
    })
  },
  report(event) {
    const id = event.currentTarget.dataset.id
    neighbor.enterReason('举报内容', '请说明举报原因', reason => this.run('report', { id, reason }, () => ui.notice('已提交给物业', 'success')))
  }
})
