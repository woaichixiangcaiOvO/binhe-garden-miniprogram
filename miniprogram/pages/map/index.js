const ui = require('../../lib/ui')

const facilities = ui.store.facilities
const marker = (point, selected) => ({
  id: point.id, latitude: point.latitude, longitude: point.longitude, iconPath: '/assets/pin.png',
  width: selected ? 28 : 21, height: selected ? 37 : 28, zIndex: selected ? 10 : 1,
  callout: { content: `${point.name} · 示意`, display: selected ? 'ALWAYS' : 'BYCLICK', color: '#fff', bgColor: '#086447', borderRadius: 7, fontSize: 12, padding: 7 }
})

Page({
  data: { large: false, query: '', items: facilities, selected: facilities[0], markers: [], offline: false, mapFailed: false },
  onLoad() {
    this.select(facilities[0])
    let receivedChange = false
    const onNetwork = result => {
      if (this.onNetwork !== onNetwork) return
      receivedChange = true
      const offline = !result.isConnected
      if (offline !== this.data.offline) this.setData({ offline, mapFailed: false })
    }
    this.onNetwork = onNetwork
    wx.onNetworkStatusChange(onNetwork)
    wx.getNetworkType({ success: result => {
      if (this.onNetwork === onNetwork && !receivedChange && result.networkType === 'none') {
        this.setData({ offline: true, mapFailed: false })
      }
    } })
  },
  onShow() { this.setData({ large: ui.store.read().large }) },
  onUnload() {
    if (this.onNetwork) wx.offNetworkStatusChange(this.onNetwork)
    this.onNetwork = null
  },
  mapError() { if (!this.data.offline && !this.data.mapFailed) this.setData({ mapFailed: true }) },
  retryMap() { if (!this.data.offline) this.setData({ mapFailed: false }) },
  select(point) {
    if (!point) return
    this.setData({ selected: point, markers: this.data.items.map(item => marker(item, point.id === item.id)) })
  },
  search(event) {
    const query = event.detail.value
    const normalized = query.trim()
    const items = facilities.filter(item => item.name.includes(normalized))
    const selected = items.find(item => item.id === this.data.selected.id) || items[0] || this.data.selected
    this.setData({ query, items, selected, markers: items.map(item => marker(item, selected.id === item.id)) })
  },
  clearSearch() { this.search({ detail: { value: '' } }) },
  pick(event) { this.select(this.data.items.find(item => item.id === Number(event.currentTarget.dataset.id))) },
  markerTap(event) { this.select(this.data.items.find(item => item.id === Number(event.detail.markerId))) }
})
