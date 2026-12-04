const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const activities = require('../../lib/activities')
const noticeExpiry = require('../../lib/notice-expiry')
const { localTime } = require('../../lib/neighborhood')
const messageTitles = {
  postHidden: '你的邻里动态已下架',
  aidPublished: '你的求助已发布',
  aidRejected: '你的求助未通过审核',
  aidHidden: '你的求助已下架',
  aidTaken: '有人接了你的求助',
  aidAccepted: '你已接下这条求助',
  aidReopened: '你的求助已重新开放',
  aidNeedsConfirmation: '互助已帮完，等你确认',
  aidConfirmed: '你的求助已确认完成',
  aidCompleted: '发布者已确认，互助完成',
  aidThanked: '发布者向你说了谢谢'
}
const services = [
  { key: 'repairs', name: '公共设施报修', icon: '/assets/service-repair.png' },
  { key: 'aid', name: '找邻居帮忙', icon: '/assets/service-help.png' },
  { key: 'notices', name: '全部通知', icon: '/assets/service-notices.png' },
  { key: 'map', name: '设施地图', icon: '/assets/service-map.png' }
]
Page({
  data: {
    large: false, latest: null, current: null, activity: null, messages: [], hasUnread: false,
    autoplayMessages: false, role: '', services, repairLabel: services[0].name, error: '', loading: false
  },
  onShow() {
    this.visible = true
    this.watchNoticeExpiry()
    this.watchMessages()
    this.setData({ large: cloud.large(), autoplayMessages: true })
    return this.refresh()
  },
  onHide() {
    this.visible = false
    clearTimeout(this.noticeTimer)
    clearTimeout(this.messageTimer)
    clearTimeout(this.messageSwipeTimer)
    this.messageSwipeActive = false
    this.pendingMessages = null
    this.setData({ autoplayMessages: false })
  },
  onUnload() { this.onHide() },
  watchMessages() {
    clearTimeout(this.messageTimer)
    if (!this.visible) return
    this.messageTimer = setTimeout(async () => {
      const request = this.homeRequest
      try {
        if (['resident', 'office'].includes(this.data.role) && !this.data.loading) {
          const messages = await cloud.call('homeMessages')
          if (this.visible && request === this.homeRequest) this.showMessages(messages)
        }
      } catch (_) {
        // Keep the current messages until the next successful refresh.
      } finally { this.watchMessages() }
    }, 30000)
  },
  watchNoticeExpiry() {
    clearTimeout(this.noticeTimer)
    const { latest } = this.data
    if (!this.visible || !latest) return
    this.noticeTimer = noticeExpiry.schedule([latest], () => {
      if (noticeExpiry.expired(this.data.latest)) {
        this.setData({ latest: null })
        void this.refresh(true)
      } else this.watchNoticeExpiry()
    })
  },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  retry() { if (!this.data.loading) return this.refresh() },
  async refresh(preserveOnError = false) {
    const request = (this.homeRequest || 0) + 1
    this.homeRequest = request
    if (!preserveOnError) this.setData({ loading: true, error: '' })
    try {
      const { latest, current, role, activity, messages = [] } = await cloud.call('home', { includeMessages: true })
      if (this.homeRequest !== request) return
      this.setData({
        latest: latest && !noticeExpiry.expired(latest) ? {
          ...latest,
          important: noticeExpiry.isImportant(latest)
        } : null,
        current: current && ui.toRepair(current), role,
        activity: activity ? activities.present(activity) : null,
        repairLabel: { office: '受理与派单', worker: '我的维修任务' }[role] || services[0].name
      })
      this.showMessages(messages)
      this.watchNoticeExpiry()
    } catch (error) {
      if (this.homeRequest === request && !preserveOnError) {
        this.pendingMessages = null
        this.setData({ latest: null, current: null, activity: null, messages: [], hasUnread: false, role: '', repairLabel: services[0].name,
          error: error.message || '暂时无法加载社区信息' })
        this.watchNoticeExpiry()
      }
    } finally { if (this.homeRequest === request) this.setData({ loading: false }) }
  },
  showMessages(rows) {
    if (this.messageSwipeActive) {
      this.pendingMessages = rows
      return
    }
    const messages = rows.map(message => ({
      ...message, title: messageTitles[message.kind] || '社区消息',
      time: message.time ? localTime(message.time) : '',
      unread: message.unread && !this.readMessageKeys?.has(message.key)
    }))
    if (JSON.stringify(messages) === JSON.stringify(this.data.messages)) return
    this.setData({ messages, hasUnread: messages.some(message => message.unread) })
  },
  pauseMessageSwipe() {
    clearTimeout(this.messageSwipeTimer)
    this.messageSwipeActive = true
    if (this.data.autoplayMessages) this.setData({ autoplayMessages: false })
  },
  settleMessageSwipe() {
    clearTimeout(this.messageSwipeTimer)
    // Let the native 300 ms swipe animation finish before updating its children.
    this.messageSwipeTimer = setTimeout(() => {
      this.messageSwipeActive = false
      const rows = this.pendingMessages
      this.pendingMessages = null
      if (rows) this.showMessages(rows)
      if (this.visible && !this.openingMessage && !this.messageModalOpen) this.setData({ autoplayMessages: true })
    }, 450)
  },
  async openMessage(event) {
    const message = this.data.messages.find(item => item.key === event.currentTarget.dataset.key)
    if (!message || this.openingMessage) return
    this.openingMessage = true
    this.setData({ autoplayMessages: false })
    try {
      if (message.unread) {
        await cloud.call('readHomeMessage', { key: message.key })
        if (!this.readMessageKeys) this.readMessageKeys = new Set()
        this.readMessageKeys.add(message.key)
        const messages = this.data.messages.map(item => item.key === message.key ? { ...item, unread: false } : item)
        this.setData({ messages, hasUnread: messages.some(item => item.unread) })
      }
      if (message.aidId) ui.open('aid', { id: message.aidId })
      else {
        this.messageModalOpen = true
        wx.showModal({
          title: message.title, content: [message.excerpt, '原因 · ' + (message.reason || '物业已下架该动态')].filter(Boolean).join('\n\n'),
          showCancel: false, confirmText: '知道了',
          complete: () => {
            this.messageModalOpen = false
            this.setData({ autoplayMessages: this.visible && !this.messageSwipeActive })
          }
        })
      }
    } catch (error) {
      ui.notice(error.message || '暂时无法打开消息，请重试')
      this.setData({ autoplayMessages: this.visible })
    } finally { this.openingMessage = false }
  },
  navigate(event) {
    const page = event.currentTarget.dataset.page
    if (page === 'notices' && this.data.role !== 'resident') ui.open(page, { view: 'community' })
    else if (['repairs', 'activities', 'notices', 'map'].includes(page)) ui.open(page)
    else if (page === 'aid') ui.neighbor('aid')
    else cloud.inDevelopment()
  },
  showCurrent() { if (this.data.current) ui.open('repair-detail', { id: this.data.current.id }) }
})
