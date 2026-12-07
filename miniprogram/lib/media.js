let counter = 0

function choose(count) {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'],
      success(result) { resolve(result.tempFiles.map(file => file.tempFilePath)) },
      fail(error) {
        const message = error.errMsg || ''
        if (message.includes('cancel')) { resolve([]); return }
        if (/auth|privacy|permission|denied/i.test(message)) {
          reject(new Error('未获得选图授权，可重选或暂不附图'))
          return
        }
        reject(new Error('未能选图，请重试或暂不附图'))
      }
    })
  })
}

function remove(path) {
  return new Promise(resolve => wx.getFileSystemManager().unlink({ filePath: path, complete: resolve }))
}

async function persist(paths) {
  const saved = []
  try {
    for (const source of paths) {
      const extension = (source.match(/\.(png|jpeg|jpg|webp|heic|gif)(?:\?.*)?$/i) || [])[1] || 'jpg'
      const target = `${wx.env.USER_DATA_PATH}/binhe-${Date.now()}-${counter++}.${extension}`
      await new Promise((resolve, reject) => {
        wx.getFileSystemManager().copyFile({ srcPath: source, destPath: target, success: resolve, fail: reject })
      })
      saved.push(target)
    }
    return saved
  } catch (_) {
    await Promise.all(saved.map(remove))
    throw new Error('照片保存失败，可以重选或暂不附图')
  }
}

async function submit(paths, save) {
  const saved = await persist(paths)
  try { return save(saved) } catch (error) {
    await Promise.all(saved.map(remove))
    throw error
  }
}

function photoHandlers(limit) {
  return {
    async addPhoto() {
      if (this.data.submitting || this.data.choosing || this.data.photos.length >= limit) return
      this.setData({ choosing: true })
      try {
        const selected = await choose(limit - this.data.photos.length)
        if (selected.length) this.setData({ photos: [...this.data.photos, ...selected] })
      } catch (error) { wx.showToast({ title: error.message, icon: 'none' }) }
      finally { this.setData({ choosing: false }) }
    },
    removePhoto(event) {
      if (this.data.submitting) return
      this.setData({ photos: this.data.photos.filter((_, index) => index !== Number(event.currentTarget.dataset.index)) })
    },
    viewPhoto(event) { wx.previewImage({ urls: this.data.photos, current: event.currentTarget.dataset.src }) }
  }
}

module.exports = { submit, photoHandlers }
