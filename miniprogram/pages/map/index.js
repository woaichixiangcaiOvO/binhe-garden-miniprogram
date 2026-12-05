const cloud = require('../../lib/formal')

// Example coordinates and directions for the experience build. Replace with verified locations together.
const facilities = [
  { id: 1, name: '快递站', category: '便民服务', location: '东门内侧，门岗旁', latitude: 30.19992, longitude: 120.22579 },
  { id: 2, name: '充电桩', category: '停车充电', location: '地下车库 B1 层，靠近 2 号电梯', latitude: 30.19942, longitude: 120.22517 },
  { id: 3, name: '健身区', category: '休闲健身', location: '中心花园南侧，儿童活动区旁', latitude: 30.19987, longitude: 120.22512 },
  { id: 4, name: '垃圾投放点', category: '公共卫生', location: '园区南侧步道旁，靠近南门', latitude: 30.19954, longitude: 120.22568 },
  { id: 5, name: '非机动车停放点', category: '停车充电', location: '南门内侧，车棚下方', latitude: 30.19929, longitude: 120.22546 },
  { id: 6, name: '公共洗手间', category: '公共卫生', location: '中心花园北侧，沿步道靠右', latitude: 30.20003, longitude: 120.22541 }
]
const marker = (point, selected) => ({
  id: point.id, latitude: point.latitude, longitude: point.longitude, iconPath: '/assets/pin.png',
  width: selected ? 28 : 21, height: selected ? 37 : 28, zIndex: selected ? 10 : 1,
  callout: { content: `${point.name} · 测试点位`, display: selected ? 'ALWAYS' : 'BYCLICK', color: '#fff', bgColor: '#086447', borderRadius: 7, fontSize: 12, padding: 7 }
})

Page({
  data: { large: false, query: '', items: facilities, selected: facilities[0], expandedId: facilities[0].id, markers: [], offline: false, mapFailed: false },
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
  onShow() { this.setData({ large: cloud.large() }) },
  onUnload() {
    if (this.onNetwork) wx.offNetworkStatusChange(this.onNetwork)
    this.onNetwork = null
  },
  mapError() { if (!this.data.offline && !this.data.mapFailed) this.setData({ mapFailed: true }) },
  retryMap() { if (!this.data.offline) this.setData({ mapFailed: false }) },
  select(point, expandedId = point?.id) {
    if (!point) return
    this.setData({ selected: point, expandedId, markers: this.data.items.map(item => marker(item, point.id === item.id)) })
  },
  search(event) {
    const query = event.detail.value
    const normalized = query.trim().toLowerCase()
    const items = facilities.filter(item => [item.name, item.category, item.location].some(value => value.toLowerCase().includes(normalized)))
    const selected = items.find(item => item.id === this.data.selected.id) || items[0] || this.data.selected
    const expandedId = normalized ? (items.length ? selected.id : null) : this.data.expandedId
    this.setData({ query, items, selected, expandedId, markers: items.map(item => marker(item, selected.id === item.id)) })
  },
  clearSearch() { this.search({ detail: { value: '' } }) },
  pick(event) {
    const id = Number(event.currentTarget.dataset.id)
    const point = this.data.items.find(item => item.id === id)
    this.select(point, this.data.expandedId === id ? null : id)
  },
  markerTap(event) { this.select(this.data.items.find(item => item.id === Number(event.detail.markerId))) }
})
