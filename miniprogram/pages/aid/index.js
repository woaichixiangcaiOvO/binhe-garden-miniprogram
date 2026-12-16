const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const neighbor = require('../../lib/neighborhood')

const actions = {
  take: ['确认接单', '接单后，可查看发布者同意共享的号码。', '我来帮忙'],
  giveup: ['无法帮忙', '放弃后，这条求助将重新开放。', '确认放弃'],
  helped: ['已帮完', '提交后由求助发布者确认。', '确认提交'],
  confirm: ['确认完成', '你已收到这次帮助？', '确认完成'],
  thank: ['感谢邻居', '向接单人发送一句谢谢。', '发送']
}
const successMessages = { take: '已接单', giveup: '已放弃，求助重新开放', helped: '已提交，等待发布者确认', confirm: '已确认完成', thank: '已发送感谢' }

Page({
  data: { large: false, task: null, residentView: false, loading: true, error: '', pending: false },
  onLoad(query) { this.id = Number(query.id) },
  onShow() { return this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const [task, role] = await Promise.all([
        cloud.call('aidDetail', { id: this.id }),
        this.viewerRole || cloud.call('session').then(account => account.role).catch(() => '')
      ])
      this.viewerRole = role
      const residentView = role === 'resident' || (this.data.mobileWeb && role === 'office')
      if (residentView && !this.data.residentView) ui.setTitle('求助详情')
      this.setData({ task: task ? neighbor.aidSummary(task) : null, residentView })
    } catch (error) { this.setData({ task: null, error: error.message || '暂时无法加载求助' }) }
    finally { this.setData({ loading: false }) }
  },
  action(event) {
    const verb = event.currentTarget.dataset.verb
    const labels = actions[verb]
    if (!labels || this.data.pending) return
    ui.confirm(labels[0], labels[1], () => this.change(verb), labels[2])
  },
  async change(verb) {
    if (this.data.pending) return
    this.setData({ pending: true })
    if (this.actionRequest?.verb !== verb) this.actionRequest = { id: this.id, verb, requestId: cloud.requestId() }
    try {
      await cloud.call('aidChange', this.actionRequest)
      this.actionRequest = null
      ui.notice(successMessages[verb], 'success')
    } catch (error) { ui.notice(error.message || '操作失败，请重试') }
    finally {
      await this.refresh()
      this.setData({ pending: false })
    }
  },
  async contact() {
    if (!this.data.task?.canContact || this.data.pending) return
    this.setData({ pending: true })
    try {
      const phone = await cloud.call('aidContact', { id: this.id })
      wx.showModal({
        title: '联系发布者', content: phone, confirmText: '拨打电话', confirmColor: '#086447',
        success: async result => {
          if (!result.confirm) return
          try {
            const currentPhone = await cloud.call('aidContact', { id: this.id })
            wx.makePhoneCall({ phoneNumber: currentPhone })
          } catch (error) {
            ui.notice(error.message || '当前无法联系发布者')
            void this.refresh()
          }
        }
      })
    } catch (error) {
      ui.notice(error.message || '当前无法查看联系方式')
      await this.refresh()
    } finally { this.setData({ pending: false }) }
  },
  report() {
    neighbor.enterReason('举报求助', '请说明举报原因', async reason => {
      try {
        await cloud.call('report', { id: this.id, reason })
        ui.notice('已提交给物业', 'success')
      } catch (error) { ui.notice(error.message || '举报失败，请重试') }
    })
  }
})
