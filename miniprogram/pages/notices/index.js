const cloud = require('../../lib/formal')
Page({
  data: { large: false, notices: [], loading: true, error: '' },
  onShow() { return this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try { this.setData({ notices: await cloud.call('notices') }) }
    catch (error) { this.setData({ error: error.message }) }
    finally { this.setData({ loading: false }) }
  }
})
