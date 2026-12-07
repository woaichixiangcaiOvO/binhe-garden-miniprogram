const cloud = require('../../lib/formal')
const ui = require('../../lib/ui')

const validDays = [1, 3, 7]
const daysLabels = validDays.map(days => days + ' 天')
const useCounts = Array.from({ length: 10 }, (_, index) => index + 1)
const useLabels = useCounts.map(uses => uses + ' 次')

function pickerColumns(homes, value) {
  const buildings = [...new Set(homes.map(home => home.building))]
  const units = [...new Set(homes.filter(home => home.building === buildings[value[0]]).map(home => home.unit))]
  const rooms = homes.filter(home => home.building === buildings[value[0]] && home.unit === units[value[1]])
  return {
    rooms,
    range: [buildings.map(number => number + '幢'), units.map(number => number + '单元'), rooms.map(home => home.room + '室')]
  }
}

Page({
  data: {
    large: false, loading: true, allowed: false, error: '', range: [[], [], []], selection: [0, 0, 0], room: null,
    daysIndex: 1, usesIndex: 1, daysLabels, useLabels,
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
      if (role !== 'office') {
        this.setData({ allowed: false, error: '仅物业可发放居民邀请码' })
        return
      }
      this.homes = await cloud.call('inviteHousePicker')
      const selection = [0, 0, 0]
      this.confirmedSelection = selection
      this.setData({ allowed: true, selection, range: pickerColumns(this.homes, selection).range, room: null })
    } catch (error) {
      this.setData({ allowed: false, error: error.message || '暂时无法连接社区服务' })
    } finally { this.setData({ loading: false }) }
  },
  scrollHouse(event) {
    const { column, value } = event.detail
    const selection = this.data.selection.map((previous, index) => index < column ? previous : index === column ? Number(value) : 0)
    this.setData({ selection, range: pickerColumns(this.homes, selection).range })
  },
  selectRoom(event) {
    if (this.data.issuing) return
    const selection = event.detail.value.map(Number)
    const { range, rooms } = pickerColumns(this.homes, selection)
    const home = rooms[selection[2]]
    if (!home) return
    this.confirmedSelection = selection
    const address = [range[0][selection[0]], range[1][selection[1]], range[2][selection[2]]].join('')
    this.setData({ selection, range, room: { id: home.id, address }, invite: null, issueError: '' })
  },
  cancelSelection() {
    const selection = this.confirmedSelection || [0, 0, 0]
    this.setData({ selection, range: pickerColumns(this.homes, selection).range })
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
      this.setData({ invite: { ...result, address: room.address, expiry: localDate.toISOString().slice(0, 16).replace('T', ' ') } })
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
