const store = require('./store')
let lastNavigation = { url: '', time: 0 }

function notice(message, icon = 'none') { wx.showToast({ title: message, icon }) }
function attempt(fn, after) {
  try {
    const value = fn()
    if (after) after(value)
    return value
  } catch (error) {
    notice(error.message || '操作未完成，请重试')
  }
}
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
function participate(callback) {
  const demo = store.read()
  if (demo.members[demo.actor]) { callback(demo); return }
  if (demo.actor === 'guest') {
    wx.showModal({
      title: '加入钱塘滨和花园', content: '首次参与请用家庭邀请码登记。', confirmText: '去登记', confirmColor: '#086447',
      success(result) { if (result.confirm) form('join') }
    })
  } else notice('请切换到居民身份')
}
function confirm(title, content, action, confirmText = '确认') {
  wx.showModal({ title, content, confirmText, confirmColor: '#086447', success(result) { if (result.confirm) action() } })
}
function preview(list, current) {
  if (list.length) wx.previewImage({ urls: list, current: current || list[0] })
}
function toRepair(order) {
  return {
    ...order, label: store.status[order.state],
    icon: /门/.test(order.place) ? '/assets/door.webp' : '/assets/building.webp',
    steps: order.steps.map((step, index) => ({ ...step, key: `${order.id}-${index}` }))
  }
}
function toTask(demo, item) {
  const { phone, ...visible } = item
  return {
    ...visible, label: store.status[item.state], author: store.name(demo, item.owner), avatar: store.avatar(demo, item.owner),
    isOwner: item.owner === demo.actor, isHelper: item.helper === demo.actor,
    helperName: item.helper ? store.name(demo, item.helper) : ''
  }
}
function setTitle(title) { wx.setNavigationBarTitle({ title }) }
module.exports = { store, notice, attempt, open, form, neighbor, participate, confirm, preview, toRepair, toTask, setTitle }
