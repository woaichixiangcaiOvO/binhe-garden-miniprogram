const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
Page({
  data: { large: false, order: null, role: '', author: '', canAssign: false, canStart: false, canResult: false, canConfirm: false, saving: false, loading: true, error: '' },
  onLoad(query) { this.id = Number(query.id) },
  onShow() { this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const { role, order } = await cloud.call('repair', { id: this.id })
      this.setData({
        role, order: ui.toRepair(order), author: order.author,
        canAssign: role === 'office' && order.state === 'waiting',
        canStart: role === 'worker' && order.state === 'assigned',
        canResult: role === 'worker' && order.state === 'working',
        canConfirm: role === 'resident' && order.state === 'repaired'
      })
    } catch (error) { this.setData({ order: null, error: error.message, canAssign: false, canStart: false, canResult: false, canConfirm: false }) }
    finally { this.setData({ loading: false }) }
  },
  async update(action, workerId) {
    if (this.data.saving) return
    this.setData({ saving: true })
    const key = action + ':' + (workerId || '')
    if (this.pending?.key !== key) this.pending = { key, id: cloud.requestId() }
    try {
      await cloud.call(action, { id: this.id, workerId, requestId: this.pending.id })
      this.pending = null
      await this.refresh()
      if (action === 'confirm') ui.notice('已确认完成', 'success')
      if (action === 'reopen') ui.notice('已退回物业')
    } catch (error) { ui.notice(error.message) }
    finally { this.setData({ saving: false }) }
  },
  async assign() {
    if (this.data.saving || this.selecting) return
    this.selecting = true
    try {
      const workers = await cloud.call('workers')
      if (!workers.length) { ui.notice('暂无可派单的维修人员'); return }
      this.setData({ workers, selectingWorker: true })
    } catch (error) { ui.notice(error.message) }
    finally { this.selecting = false }
  },
  closeWorkers() { this.setData({ selectingWorker: false }) },
  chooseWorker(event) {
    const worker = this.data.workers.find(item => item.id === Number(event.currentTarget.dataset.id))
    if (!worker) return
    ui.confirm('受理并派单', '将这条工单指派给' + worker.name + '？', () => {
      this.closeWorkers()
      this.update('assign', worker.id)
    }, '确认派单')
  },
  start() { this.update('start') },
  result() { ui.form('result', { id: this.id }) },
  confirmRepair() { ui.confirm('确认完成', '确认这项公共设施问题已解决？', () => this.update('confirm')) },
  reopen() { ui.confirm('仍有问题', '提交后，物业将继续处理同一工单。', () => this.update('reopen'), '提交') },
  previewPhotos(event) { const { photos, src } = event.currentTarget.dataset; ui.preview(photos, src) }
})
