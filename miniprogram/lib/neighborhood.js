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

function feedPost(post) {
  return {
    ...post, time: localTime(post.created_at), label: reviewLabels[post.status],
    comments: (post.comments || []).map(reply => ({ ...reply, label: reviewLabels[reply.status] }))
  }
}

function photoFailed(event) {
  const { list, id, index, url } = event.currentTarget.dataset
  const rows = this.data[list]
  const row = rows?.find(item => item.id === id)
  if (!row || row.photos?.[index] !== url) return
  const setPhotos = (photos, expected) => {
    const current = this.data[list]
    const rowIndex = current.findIndex(item => item.id === id && item.photos === expected)
    if (rowIndex >= 0) this.setData({ [`${list}[${rowIndex}].photos`]: photos })
  }
  const expected = row.photos
  const key = list + ':' + id
  this.photoRetries ??= new Set()
  const blank = expected.map((item, slot) => slot === index ? '' : item)
  if (this.photoRetries.has(key)) {
    if (!this.photoRefreshing?.has(key)) setPhotos(blank, expected)
    return
  }
  this.photoRetries.add(key)
  this.photoRefreshing ??= new Set()
  this.photoRefreshing.add(key)
  return cloud.call('postPhotos', { id: row.contentId || id })
    .then(photos => setPhotos(photos, expected))
    .catch(() => setPhotos(expected.map(() => ''), expected))
    .finally(() => this.photoRefreshing.delete(key))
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

module.exports = { reviewLabels, kinds, localTime, aidSummary, feedPost, photoFailed, enterReason }
