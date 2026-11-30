const ui = require('../../lib/ui')

const facilities = ui.store.facilities
const marker = (point, selected) => ({
  id: point.id, latitude: point.latitude, longitude: point.longitude, iconPath: '/assets/pin.png',
  width: selected ? 28 : 21, height: selected ? 37 : 28, zIndex: selected ? 10 : 1,
  callout: { content: `${point.name} · 示意`, display: selected ? 'ALWAYS' : 'BYCLICK', color: '#fff', bgColor: '#086447', borderRadius: 7, fontSize: 12, padding: 7 }
})

Page({
  data: { large: false, query: '', items: facilities, selected: facilities[0], markers: [], offline: false },
  onLoad() {
    this.select(facilities[0])
    wx.getNetworkType({ success: result => this.setData({ offline: result.networkType === 'none' }) })
    this.onNetwork = result => this.setData({ offline: !result.isConnected })
    wx.onNetworkStatusChange(this.onNetwork)
  },
  onShow() { this.setData({ large: ui.store.read().large }) },
  onUnload() { if (this.onNetwork) wx.offNetworkStatusChange(this.onNetwork) },
  select(point) {
    if (!point) return
    this.setData({ selected: point, markers: this.data.items.map(item => marker(item, point.id === item.id)) })
  },
  search(event) {
    const query = event.detail.value
    const normalized = query.trim()
    const items = facilities.filter(item => item.name.includes(normalized))
    this.setData({ query, items })
    const matching = items.find(item => item.id === this.data.selected.id) || items[0]
    if (matching) this.select(matching)
    else this.setData({ markers: [] })
  },
  clearSearch() { this.search({ detail: { value: '' } }) },
  pick(event) { this.select(facilities.find(item => item.id === Number(event.currentTarget.dataset.id))) },
  markerTap(event) { this.select(facilities.find(item => item.id === Number(event.detail.markerId))) }
})
