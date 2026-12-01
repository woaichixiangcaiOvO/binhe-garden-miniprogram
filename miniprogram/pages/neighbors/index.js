const ui = require('../../lib/ui')

const banners = { feed: '/assets/river-neighbors.webp', aid: '/assets/river-aid.webp', clubs: '/assets/river-clubs.webp' }

function postInfo(demo, post) {
  return {
    ...post, author: ui.store.name(demo, post.owner), avatar: ui.store.avatar(demo, post.owner),
    likesCount: post.likes.length + (post.sampleLikes || 0), liked: post.likes.includes(demo.actor),
    comments: post.comments.map((comment, index) => ({ ...comment, key: `${post.id}-${index}`, name: ui.store.name(demo, comment.owner) }))
  }
}

Page({
  data: {
    bundledPreview: '',
    tab: 'feed', large: false, mine: false, joinedOnly: false, banner: banners.feed,
    groupId: 'chess', group: null, groups: ui.store.groups, joined: false, posts: [], tasks: [], events: [],
    commentId: 0, comment: '', keyboard: 0, commentFocus: false
  },
  onShow() {
    const app = getApp()
    const entry = app.globalData.neighborEntry
    app.globalData.neighborEntry = null
    if (entry) {
      this.refresh({ tab: entry.tab, mine: !!entry.mine, joinedOnly: !!entry.joined })
      wx.pageScrollTo({ scrollTop: 0, duration: 0 })
      return
    }
    this.refresh()
  },
  onHide() { if (this.data.commentId) this.closeComment() },
  refresh(changes = {}) {
    const demo = ui.store.read()
    const { tab, groupId, joinedOnly, mine } = { ...this.data, ...changes }
    const patch = { ...changes, large: demo.large, banner: banners[tab] }
    if (tab === 'feed') patch.posts = demo.posts.map(post => postInfo(demo, post))
    if (tab === 'aid') patch.tasks = demo.tasks.filter(task => !mine || [task.owner, task.helper].includes(demo.actor)).map(task => ui.toTask(demo, task))
    if (tab === 'clubs') {
      const subscriptions = demo.subscriptions[demo.actor] || []
      const groups = ui.store.groups.filter(group => !joinedOnly || subscriptions.includes(group.id))
      const group = groups.find(entry => entry.id === groupId) || groups[0] || null
      Object.assign(patch, {
        group, groups, groupId: group ? group.id : groupId, joined: !!group && subscriptions.includes(group.id),
        events: group ? demo.events.filter(event => event.group === group.id).map(event => ({
          ...event, remaining: event.capacity - event.people.length, signedUp: event.people.includes(demo.actor),
          isOwner: event.owner === demo.actor, passed: ui.store.eventTime(event) <= Date.now()
        })) : []
      })
    }
    this.setData(patch)
  },
  chooseTab(event) {
    const tab = event.currentTarget.dataset.tab
    if (tab === this.data.tab) return
    if (this.data.commentId) this.closeComment()
    this.refresh({ tab, mine: false, joinedOnly: false })
  },
  chooseFilter(event) {
    const mine = event.currentTarget.dataset.mine === 'yes'
    if (mine === this.data.mine) return
    this.refresh({ mine })
  },
  chooseGroup(event) {
    this.refresh({ groupId: event.currentTarget.dataset.id })
  },
  allGroups() { this.refresh({ joinedOnly: false }) },
  publish() { ui.participate(() => ui.open('post')) },
  publishTask() { ui.participate(() => ui.form('task')) },
  publishEvent() { ui.participate(() => ui.form('event', { group: this.data.groupId })) },
  like(event) { ui.participate(() => ui.attempt(() => ui.store.act('like', event.currentTarget.dataset.id), () => this.refresh())) },
  startComment(event) {
    ui.participate(() => {
      const id = Number(event.currentTarget.dataset.id)
      this.setData({ commentId: id, comment: '', commentFocus: true })
    })
  },
  closeComment() {
    this.setData({ commentId: 0, comment: '', keyboard: 0, commentFocus: false })
    wx.hideKeyboard()
  },
  writeComment(event) { this.setData({ comment: event.detail.value }) },
  keyboardChange(event) {
    if (!this.data.commentId) return
    const keyboard = event.detail.height
    this.setData({ keyboard })
    if (!keyboard) return
    const id = this.data.commentId
    const screen = wx.getWindowInfo().windowHeight
    this.createSelectorQuery().select(`#post-${id}`).boundingClientRect().selectViewport().scrollOffset().exec(([rect, page]) => {
      if (!rect || !page || rect.bottom <= screen - keyboard - 66 || id !== this.data.commentId) return
      wx.pageScrollTo({ scrollTop: Math.max(0, page.scrollTop + Math.min(rect.top - 12, rect.bottom - screen + keyboard + 72)), duration: 160 })
    })
  },
  sendComment() {
    if (!this.data.commentId || !this.data.comment.trim()) return
    ui.attempt(() => ui.store.act('comment', this.data.commentId, this.data.comment), () => { this.closeComment(); this.refresh() })
  },
  photo(event) {
    const { photos, src } = event.currentTarget.dataset
    if (src.startsWith('/assets/')) {
      this.setData({ bundledPreview: src })
      return
    }
    ui.preview(photos, src)
  },
  closeBundledPreview() { this.setData({ bundledPreview: '' }) },
  holdPreview() {},
  take(event) {
    const id = event.currentTarget.dataset.id
    ui.participate(() => ui.confirm('确认帮忙', '接单后可以查看联系信息。', () => {
      ui.attempt(() => ui.store.act('task', id, 'take'), () => { this.refresh(); ui.open('aid', { id }) })
    }, '我来帮忙'))
  },
  openAid(event) { ui.open('aid', { id: event.currentTarget.dataset.id }) },
  joinGroup() {
    ui.participate(() => ui.attempt(() => ui.store.act('group', 0, this.data.groupId), () => this.refresh()))
  },
  rsvp(event) {
    ui.participate(() => ui.attempt(() => ui.store.act('rsvp', event.currentTarget.dataset.id), () => this.refresh()))
  }
})
