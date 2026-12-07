const ui = require('../../lib/ui')
const cloud = require('../../lib/formal')
const residentTitles = {
  waiting: '等待物业处理',
  assigned: '物业已安排维修人员',
  working: '维修人员正在处理',
  repaired: '维修已完成，请确认结果',
  closed: '工单已完成'
}
Page({
  data: { large: false, order: null, role: '', author: '', residentTitle: '', residentSteps: [], residentResult: null, canAssign: false, canStart: false, canResult: false, canConfirm: false, saving: false, loading: true, error: '', retryAction: false },
  onLoad(query) { this.id = Number(query.id) },
  onShow() { this.refresh() },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()) },
  async refresh() {
    this.setData({ large: cloud.large(), loading: true, error: '' })
    try {
      const requestedAt = Date.now()
      const result = await cloud.call('repair', { id: this.id })
      const { role } = result
      const order = ui.toRepair(result.order)
      const canConfirm = role === 'resident' && order.state === 'repaired'
      const residentSteps = role === 'resident' ? [...order.steps].reverse() : []
      const latest = residentSteps[0]
      this.photosRequestedAt = requestedAt
      if (role !== this.data.role) ui.setTitle(role === 'office' ? '工单详情' : '公共设施报修')
      this.setData({
        role, order, author: order.author,
        residentTitle: role === 'resident' ? residentTitles[order.state] || order.label : '',
        residentSteps,
        residentResult: canConfirm && latest ? { ...latest, text: latest.text.replace(/^维修结果[：:]\s*/, '') } : null,
        canAssign: role === 'office' && order.state === 'waiting',
        canStart: role === 'worker' && order.state === 'assigned',
        canResult: role === 'worker' && order.state === 'working',
        canConfirm
      })
    } catch (error) { this.setData({ order: null, error: error.message, canAssign: false, canStart: false, canResult: false, canConfirm: false }) }
    finally { this.setData({ loading: false }) }
  },
  async update(action, workerId) {
    if (this.data.saving) return
    const key = action + ':' + (workerId || '')
    if (this.data.retryAction && this.pending?.key !== key) return
    this.setData({ saving: true })
    if (this.pending?.key !== key) this.pending = { key, id: cloud.requestId(), action, workerId }
    try {
      await cloud.call(action, { id: this.id, workerId, requestId: this.pending.id })
      this.pending = null
      this.setData({ retryAction: false })
      await this.refresh()
      if (action === 'confirm') ui.notice('已确认完成', 'success')
      if (action === 'reopen') ui.notice('已退回物业')
    } catch (error) {
      const retryAction = error.code === 'RESPONSE_UNCONFIRMED'
      this.setData({ retryAction })
      if (!retryAction) ui.notice(error.message)
    }
    finally { this.setData({ saving: false }) }
  },
  retryPending() {
    if (!this.data.retryAction || !this.pending) return
    return this.update(this.pending.action, this.pending.workerId)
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
  async previewPhotos(event) {
    const { photos, src } = event.currentTarget.dataset
    if (Date.now() - this.photosRequestedAt < 120000) {
      ui.preview(photos, src)
      return
    }

    const stepIndex = this.data.order?.steps.findIndex(step => step.photos.includes(src))
    if (stepIndex == null || stepIndex < 0 || this.refreshingPhoto) return
    const photoIndex = this.data.order.steps[stepIndex].photos.indexOf(src)
    this.refreshingPhoto = true
    try {
      await this.refresh()
      const refreshed = this.data.order?.steps[stepIndex]?.photos
      if (refreshed?.[photoIndex]) ui.preview(refreshed, refreshed[photoIndex])
      else if (this.data.order) ui.notice('照片暂时无法打开')
      else ui.notice(this.data.error || '照片暂时无法打开')
    } finally {
      this.refreshingPhoto = false
    }
  }
})
