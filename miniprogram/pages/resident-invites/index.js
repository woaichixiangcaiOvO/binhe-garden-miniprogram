const cloud = require('../../lib/formal')
const ui = require('../../lib/ui')

const validDays = [1, 3, 7]
const daysLabels = validDays.map(days => days + ' 天')
const useCounts = Array.from({ length: 10 }, (_, index) => index + 1)
const useLabels = useCounts.map(uses => uses + ' 次')

Page({
  data: {
    large: false, loading: true, allowed: false, error: '', query: '', rooms: [], room: null,
    searching: false, searched: false, searchError: '', daysIndex: 1, usesIndex: 1, daysLabels, useLabels,
    issuing: false, issueError: '', invite: null
  },
  onShow() { this.visible = true; return this.load() },
  onHide() {
    this.visible = false
    this.setData({ invite: null })
  },
  onUnload() { this.visible = false },
  async load() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const { role } = await cloud.call('session')
      this.setData({ allowed: role === 'office', error: role === 'office' ? '' : '仅物业可发放居民邀请码' })
    } catch (error) {
      this.setData({ allowed: false, error: error.message || '暂时无法连接社区服务' })
    } finally { this.setData({ loading: false }) }
  },
  inputQuery(event) {
    this.searchRequest = null
    this.setData({ query: event.detail.value, rooms: [], room: null, invite: null, searching: false, searched: false, searchError: '', issueError: '' })
  },
  async search() {
    if (!this.data.allowed || this.data.issuing) return
    const query = this.data.query.trim()
    if (!query) { this.setData({ searchError: '请输入楼栋或房号' }); return }
    const request = {}
    this.searchRequest = request
    this.setData({ searching: true, searched: false, searchError: '' })
    try {
      const rooms = await cloud.call('inviteHomes', { query })
      if (this.searchRequest === request) this.setData({ rooms, searched: true })
    } catch (error) {
      if (this.searchRequest === request) this.setData({ searchError: error.message || '搜索失败，请重试' })
    } finally {
      if (this.searchRequest === request) this.setData({ searching: false })
    }
  },
  selectRoom(event) {
    const id = Number(event.currentTarget.dataset.id)
    const room = this.data.rooms.find(item => item.id === id)
    if (room && !this.data.issuing) this.setData({ room, invite: null, issueError: '' })
  },
  pickDays(event) { this.setData({ daysIndex: Number(event.detail.value), invite: null, issueError: '' }) },
  pickUses(event) { this.setData({ usesIndex: Number(event.detail.value), invite: null, issueError: '' }) },
  async issue() {
    const { room, daysIndex, usesIndex, issuing, invite } = this.data
    if (!this.data.allowed || !room || issuing || invite) return
    const days = validDays[daysIndex]
    const uses = useCounts[usesIndex]
    const signature = [room.id, days, uses].join(':')
    if (this.pending?.signature !== signature) this.pending = { signature, requestId: cloud.requestId() }
    this.setData({ issuing: true, issueError: '' })
    try {
      const result = await cloud.call('inviteIssue', { homeId: room.id, days, uses, requestId: this.pending.requestId })
      if (!this.visible) return
      const localDate = new Date(Date.parse(result.expiresAt) + 8 * 3600000)
      this.setData({ invite: { ...result, expiry: localDate.toISOString().slice(0, 16).replace('T', ' ') } })
      this.pending = null
    } catch (error) {
      if (this.visible) this.setData({ issueError: error.message || '发放结果未确认，请重试' })
    } finally { this.setData({ issuing: false }) }
  },
  copy() {
    const { invite } = this.data
    if (invite) wx.setClipboardData({ data: invite.code, fail: () => ui.notice('复制失败，请手动选取邀请码') })
  },
  reset() { this.setData({ invite: null }) }
})
