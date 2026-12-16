const formal = require('../../lib/formal')
const activities = require('../../lib/activities')
const ui = require('../../lib/ui')
Page({
  data: {
    large: false, current: 'all', filters: [{ id: 'all', name: '全部' }, ...activities.categories],
    rows: [], items: [], groups: [], showGroups: false, mine: false, registered: false, role: '', loading: true, error: '', pending: ''
  },
  onLoad(query) {
    const mine = query.view === 'mine'
    const registered = query.view === 'registered'
    const current = activities.categories.some(item => item.id === query.category) ? query.category : 'all'
    this.setData({ mine, registered, current, showGroups: mine || query.view === 'groups' })
    if (this.data.mobileWeb && query.view === 'groups') ui.setTitle('兴趣小组')
    if (mine) ui.setTitle('已加入的小组')
    if (registered) ui.setTitle('我报名的活动')
  },
  onShow() {
    this.setData({ large: formal.large() })
    return this.refresh()
  },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    const request = (this.boardRequest || 0) + 1
    this.boardRequest = request
    this.setData({ error: '', loading: this.data.loading || this.data.registered })
    try {
      const { rows: upcoming, groups, role } = await activities.browse()
      if (request !== this.boardRequest) return
      const rows = this.data.registered && role !== 'resident' ? [] : upcoming
      this.setData({
        rows, role, groups: this.groupRows(groups), items: this.filtered(rows, this.data.current), loading: false
      })
    } catch (error) {
      if (request === this.boardRequest) this.setData({ error: error.message || '活动暂时无法加载', loading: false })
    }
  },
  groupRows(joined) {
    const groups = activities.categories.map(item => ({ ...item, joined: joined.includes(item.id) }))
    return this.data.mine ? groups.filter(item => item.joined) : groups
  },
  select(event) {
    const current = event.currentTarget.dataset.id
    if ((this.data.mine || (this.data.mobileWeb && this.data.showGroups)) && this.data.role === 'resident') {
      ui.open('activities', current === 'all' ? { view: 'groups' } : { category: current })
      return
    }
    if (this.data.mine) {
      this.setData({ mine: false })
      ui.setTitle('近期活动')
      void this.refresh()
    }
    if (current === this.data.current) return
    this.setData({ current, items: this.filtered(this.data.rows, current) })
  },
  filtered(rows, current) {
    if (this.data.registered) return rows.filter(item => item.signedUp)
    return current === 'all' ? rows : rows.filter(item => item.category === current)
  },
  create() {
    ui.form('event', this.data.current === 'all' ? {} : { category: this.data.current })
  },
  browseUpcoming() { ui.open('activities') },
  joinCommunity() { ui.form('join') },
  membership(event) {
    const group = this.data.groups.find(item => item.id === event.currentTarget.dataset.id)
    if (this.data.mobileWeb && group?.joined) return ui.confirm("退出" + group.name + "小组？", "退出后可以重新加入。", () => this.changeMembership(event), "退出小组")
    return this.changeMembership(event)
  },
  async changeMembership(event) {
    if (this.data.pending) return
    const group = this.data.groups.find(item => item.id === event.currentTarget.dataset.id)
    if (!group) return
    this.setData({ pending: group.id })
    try {
      const { joined } = await formal.call('groupMembership', { category: group.id, joined: !group.joined })
      ui.notice(joined ? '已加入小组' : '已退出小组', 'success')
      if (this.data.mobileWeb) {
        this.boardRequest++
        const groups = this.data.groups.map(row => row.id === group.id ? { ...row, joined } : row)
        this.setData({ groups: groups.filter(row => !this.data.mine || row.joined) })
      } else await this.refresh()
    } catch (error) { ui.notice(error.message || '小组操作失败，请重试') }
    finally { this.setData({ pending: '' }) }
  },
  async rsvp(event) {
    if (this.data.pending) return
    const row = this.data.rows.find(item => item.id === Number(event.currentTarget.dataset.id))
    if (!row || row.organizer || row.remaining === null || (!row.signedUp && !row.remaining)) return
    this.setData({ pending: String(row.id) })
    try {
      const result = await formal.call('activityRsvp', { id: row.id, joined: !row.signedUp })
      this.boardRequest += 1
      const rows = this.data.rows.map(item => item.id === row.id ? activities.present({
        ...item, signedUp: result.joined, remaining: result.remaining
      }) : item)
      this.setData({ rows, items: this.filtered(rows, this.data.current), error: '', loading: false })
      ui.notice(result.joined ? '报名成功' : '已取消报名', 'success')
    } catch (error) {
      ui.notice(error.message || '报名操作失败，请重试')
      await this.refresh()
    } finally { this.setData({ pending: '' }) }
  }
})
