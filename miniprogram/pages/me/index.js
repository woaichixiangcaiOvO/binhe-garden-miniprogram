const ui = require('../../lib/ui')

Page({
  data: { large: false, actor: 'guest', actorName: '', member: null, avatar: '', sheet: false, roles: [] },
  onShow() { this.refresh() },
  refresh() {
    const demo = ui.store.read()
    const roles = Object.entries(ui.store.roles).map(([id, name]) => ({ id, name }))
    Object.keys(demo.members).filter(id => !ui.store.roles[id]).forEach(id => roles.push({ id, name: ui.store.name(demo, id) }))
    this.setData({ large: demo.large, actor: demo.actor, actorName: ui.store.name(demo, demo.actor), member: demo.members[demo.actor] || null, avatar: ui.store.avatar(demo, demo.actor), roles })
  },
  largeChange(event) { ui.attempt(() => ui.store.act('large', 0, event.detail.value), () => this.refresh()) },
  openRoles() { this.setData({ sheet: true }) },
  closeRoles() { this.setData({ sheet: false }) },
  stop() {},
  pickRole(event) {
    ui.attempt(() => ui.store.act('switch', 0, event.detail.value), () => {
      this.closeRoles()
      this.refresh()
    })
  },
  go(event) {
    const name = event.currentTarget.dataset.name
    if (name === 'join' || name === 'profile') ui.form(name)
    else if (name === 'aid') ui.neighbor('aid', { mine: true })
    else if (name === 'clubs') ui.neighbor('clubs', { joined: true })
    else if (name === 'repairs' || name === 'notices') ui.open(name)
  }
})
