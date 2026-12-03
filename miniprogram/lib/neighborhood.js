const ui = require('./ui')
const cloud = require('./formal')

const reviewLabels = { pending: '待审核', published: '已发布', rejected: '未通过', hidden: '已下架' }
const aidLabels = { open: '待接单', helping: '进行中', review: '待确认', done: '已完成' }
const kinds = { post: '动态', comment: '评论', aid: '求助' }

function localTime(value) {
  return new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(5,16).replace('T',' ')
}

function aidSummary(task) {
  return {
    ...task,
    time: localTime(task.created_at),
    label: task.status === 'published' ? aidLabels[task.state] : reviewLabels[task.status]
  }
}

function previewPost(id) {
  return cloud.call('postPhotos', { id }).then(urls => ui.preview(urls))
}

function enterReason(title, placeholder, callback) {
  wx.showModal({
    title, editable: true, placeholderText: placeholder, confirmText: '提交', confirmColor: '#086447',
    success(result) {
      if (!result.confirm) return
      const content = (result.content || '').trim()
      if (!content || content.length > 160) { ui.notice('请填写原因，限 160 字'); return }
      callback(content)
    }
  })
}

module.exports = { reviewLabels, kinds, localTime, aidSummary, previewPost, enterReason }
