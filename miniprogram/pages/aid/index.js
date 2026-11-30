const ui = require('../../lib/ui')

const thanksOptions = ['发一句谢谢', '模拟答谢 5 元', '模拟答谢 10 元']

Page({
  data: { large: false, task: null },
  onLoad(query) { this.id = Number(query.id) },
  onShow() { this.refresh() },
  refresh() {
    const demo = ui.store.read()
    const task = ui.store.get(demo.tasks, this.id)
    this.setData({ large: demo.large, task: task ? ui.toTask(demo, task) : null })
  },
  change(action, after) {
    ui.attempt(() => ui.store.act('task', this.id, action), () => { this.refresh(); if (after) after() })
  },
  take() { ui.participate(() => ui.confirm('确认帮忙', '接单后可以查看联系信息。', () => this.change('take'), '我来帮忙')) },
  giveup() { ui.confirm('无法帮忙', '这条求助将重新开放给其他邻居。', () => this.change('giveup', () => wx.navigateBack())) },
  done() { ui.confirm('已帮完', '提交后由发布者确认。', () => this.change('done')) },
  confirmDone() { ui.confirm('确认完成', '确认已经收到这次帮助？', () => this.change('confirm', () => this.thank())) },
  contact() {
    ui.attempt(() => ui.store.taskPhone(ui.store.read(), this.id), phone => {
      wx.showModal({
        title: '联系发布者', content: `${phone}\n演示号码请勿拨打`, confirmText: '拨打电话', confirmColor: '#086447',
        success(result) { if (result.confirm) ui.notice('已模拟拨打电话') }
      })
    })
  },
  thank() {
    const task = this.data.task
    if (!task || !task.isOwner || task.thanks) return
    wx.showActionSheet({
      itemList: thanksOptions,
      success: result => this.change(thanksOptions[result.tapIndex], () => ui.notice('已发送答谢', 'success'))
    })
  }
})
