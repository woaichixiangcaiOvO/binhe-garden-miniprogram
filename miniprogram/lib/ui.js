const repairLabels = { waiting: '待受理', assigned: '已派单', working: '维修中', repaired: '已修好', closed: '已完成' }
let lastNavigation = { url: '', time: 0 }

function notice(message, icon = 'none') { wx.showToast({ title: message, icon }) }
function open(page, params = {}) {
  const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
  const url = `/pages/${page}/index${query ? `?${query}` : ''}`
  const time = Date.now()
  if (lastNavigation.url === url && time - lastNavigation.time < 360) return
  lastNavigation = { url, time }
  wx.navigateTo({
    url,
    fail() {
      if (lastNavigation.url === url && lastNavigation.time === time) lastNavigation = { url: '', time: 0 }
      notice('页面未能打开，请重试')
    }
  })
}
function form(kind, extra) { open('form', { kind, ...extra }) }
function neighbor(tab, extra = {}) {
  getApp().globalData.neighborEntry = { tab, ...extra }
  wx.switchTab({ url: '/pages/neighbors/index' })
}
function confirm(title, content, action, confirmText = '确认') {
  wx.showModal({ title, content, confirmText, confirmColor: '#086447', success(result) { if (result.confirm) action() } })
}
function preview(list, current) {
  if (list.length) wx.previewImage({ urls: list, current: current || list[0] })
}
function toRepair(order) {
  return {
    ...order, label: repairLabels[order.state],
    icon: /门/.test(order.place) ? '/assets/door.jpg' : '/assets/building.jpg',
    steps: order.steps.map((step, index) => ({ ...step, key: `${order.id}-${index}` }))
  }
}
function setTitle(title) { wx.setNavigationBarTitle({ title }) }
module.exports = { notice, open, form, neighbor, confirm, preview, toRepair, setTitle }
