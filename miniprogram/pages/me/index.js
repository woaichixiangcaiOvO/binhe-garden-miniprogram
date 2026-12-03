const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
Page({
  data: { large: false, account: null, loading: true, error: '' },
  onShow() { this.refresh() },
  async refresh() {
    this.setData({ loading: true, large: cloud.large(), error: '' })
    try { this.setData({ account: await cloud.call('session') }) }
    catch (error) { this.setData({ account: null, error: error.message }) }
    finally { this.setData({ loading: false }) }
  },
  largeChange(event) {
    cloud.setLarge(event.detail.value)
    this.setData({ large: event.detail.value })
  },
  go(event) {
    const name = event.currentTarget.dataset.name
    if (name === 'join' || name === 'profile' || name === 'notice') ui.form(name)
    else if (name === 'repairs' || name === 'moderation') ui.open(name)
    else if (name === 'aid') ui.neighbor('aid', { mine: true })
    else if (name === 'clubs') ui.open('activities', { view: 'mine' })
    else cloud.inDevelopment()
  }
})
