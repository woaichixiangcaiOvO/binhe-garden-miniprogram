const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const neighbor = require('../../lib/neighborhood')
const activities = require('../../lib/activities')
const banners = { feed: '/assets/river-neighbors.jpg', aid: '/assets/river-aid.jpg', clubs: '/assets/club-river-pavilion.jpg' }

Page({
  data: {
    tab: 'feed', large: false, mine: false, role: '', loading: true, error: '',
    banner: banners.feed, posts: [], aidSections: [], upcoming: null, pending: false, morePostsAvailable: false, loadingMore: false, commentId: 0, comment: '', keyboard: 0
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
  async readBoard(tab, mine, role) {
    if (tab === 'clubs') {
      const { rows, groups } = await activities.browse()
      return { upcoming: rows[0] || null, ...(this.data.mobileWeb ? { mobileGroups: activities.categories.map(g => ({ ...g, joined: groups.includes(g.id) })) } : {}) }
    }
    if (!role) role = (await cloud.call('session')).role
    if (role !== 'resident' && role !== 'office') return { role, posts: [], aidSections: [] }
    const officeFeed = role === 'office' && tab === 'feed'
    const rows = await cloud.call(officeFeed ? 'publishedPosts' : tab === 'feed' ? 'neighborhoodFeed' : 'aidBoard', { mine })
    if (tab === 'feed') return { role, posts: rows.map(neighbor.feedPost), morePostsAvailable: officeFeed && rows.length === 20 }
    const tasks = rows.map(neighbor.aidSummary)
    if (mine) return { role, aidSections: tasks.length ? [{ title: '', tasks }] : [] }
    const available = []
    const other = []
    for (const task of tasks) {
      const section = task.status === 'published' && task.state === 'open' && !task.own ? available : other
      section.push(task)
    }
    return { role, aidSections: [{ title: '可以帮忙', tasks: available }, { title: '其他求助', tasks: other }]
      .filter(section => section.tasks.length) }
  },
  async refresh(reason) {
    const request = this.boardRequest = (this.boardRequest || 0) + 1
    const { tab, mine } = this.data
    const board = this.webBoards?.open(tab, mine, reason === 'switch')
    this.setData({ large: cloud.large(), loading: !board?.snapshot, error: '', ...board?.snapshot })
    try {
      const result = await (board ? board.ready : this.readBoard(tab, mine))
      if (this.boardRequest !== request) return
      if (tab === 'feed') this.photoRetries = new Set()
      this.setData({ ...result, loading: false })
    } catch (error) {
      if (this.boardRequest === request) this.setData({ loading: false, error: error.message || '暂时无法加载，请重试' })
    }
  },
  select(event) {
    const tab = event.currentTarget.dataset.tab
    if (tab === this.data.tab || this.data.pending) return
    if (this.data.commentId) this.closeComment()
    this.setData({ tab, mine: false, banner: banners[tab] })
    return this.refresh('switch')
  },
  filter(event) {
    const mine = event.currentTarget.dataset.mine === 'yes'
    if (mine === this.data.mine) return
    this.setData({ mine })
    return this.refresh('switch')
  },
  browseActivities() { ui.open('activities') },
  activities() { ui.open('activities', { view: 'groups' }) },
  openUpcoming() { ui.open('activities') },
  join() { ui.form('join') },
  openReports() { if (this.data.role === 'office') ui.open('moderation', { tab: 'reports' }) },
  hidePost(event) {
    if (this.data.role !== 'office' || this.data.pending) return
    const { id } = event.currentTarget.dataset
    neighbor.enterReason('下架动态', '填写给作者看的下架原因', reason =>
      this.run('hidePost', { id, reason }, () => ui.notice('动态已下架', 'success')))
  },
  async morePosts() {
    const { posts, role, loadingMore, morePostsAvailable } = this.data
    if (role !== 'office' || loadingMore || !morePostsAvailable || !posts.length) return
    const request = this.boardRequest
    this.setData({ loadingMore: true })
    try {
      const rows = await cloud.call('publishedPosts', { beforeId: posts[posts.length - 1].id })
      if (this.boardRequest === request) this.setData({
        posts: [...this.data.posts, ...rows.map(neighbor.feedPost)], morePostsAvailable: rows.length === 20
      })
    } catch (error) { ui.notice(error.message || '暂时无法加载更多') }
    finally { this.setData({ loadingMore: false }) }
  },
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
  photoFailed: neighbor.photoFailed,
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
