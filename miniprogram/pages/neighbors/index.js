const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
Page({
  data: { large: false, tab: 'feed' },
  onShow() { this.setData({ large: cloud.large() }) },
  select(event) { this.setData({ tab: event.currentTarget.dataset.tab }) },
  activities() { ui.open('activities', { view: 'groups' }) }
})
