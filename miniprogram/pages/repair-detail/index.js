const ui = require('../../lib/ui')

Page({
  data: { large: false, order: null, role: '', body: '', canAssign: false, canStart: false, canResult: false, canConfirm: false, saving: false },
  onLoad(query) { this.id = Number(query.id) },
  onShow() { this.refresh() },
  refresh() {
    const demo = ui.store.read()
    const order = ui.store.get(demo.fixes, this.id)
    const role = demo.actor === 'office' ? 'office' : demo.actor === 'tech' ? 'worker' : 'resident'
    if (role !== this.data.role) ui.setTitle({ office: '报修工单', worker: '我的维修任务', resident: '公共设施报修' }[role])
    if (!ui.store.canReadRepair(demo, order)) { this.setData({ large: demo.large, order: null, role }); return }
    this.setData({
      large: demo.large, order: ui.toRepair(order), role, author: ui.store.name(demo, order.owner),
      canAssign: role === 'office' && order.state === 'waiting',
      canStart: demo.actor === order.worker && order.state === 'assigned',
      canResult: demo.actor === order.worker && order.state === 'working',
      canConfirm: demo.actor === order.owner && order.state === 'repaired'
    })
  },
  update(action) {
    if (this.data.saving) return
    this.setData({ saving: true })
    try {
      ui.store.act('repair', this.id, action)
      this.refresh()
      if (action === 'confirm') ui.notice('已确认完成', 'success')
      if (action === 'reopen') ui.notice('已退回物业')
    } catch (error) { ui.notice(error.message) }
    finally { this.setData({ saving: false }) }
  },
  assign() { ui.confirm('受理并派单', '将这条工单指派给周师傅。', () => this.update('assign'), '确认派单') },
  start() { this.update('start') },
  result() { ui.form('result', { id: this.id }) },
  confirmRepair() { ui.confirm('确认完成', '确认这项公共设施问题已解决？', () => this.update('confirm')) },
  reopen() { ui.confirm('仍有问题', '提交后，物业将继续处理同一工单。', () => this.update('reopen'), '提交') },
  previewPhotos(event) { const { photos, src } = event.currentTarget.dataset; ui.preview(photos, src) }
})
