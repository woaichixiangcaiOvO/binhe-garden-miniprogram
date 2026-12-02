const config = require('./formal-config')
let initialized = false
const largeKey = 'binhe.garden.formal.large'

async function call(action, data = {}) {
  if (!config.env) throw new Error('当前版本尚未连接社区服务')
  if (!initialized) {
    wx.cloud.init({ env: config.env })
    initialized = true
  }
  const { result } = await wx.cloud.callFunction({ name: 'community', data: { action, data } })
  if (!result || !result.ok) throw new Error(result?.message || '社区服务暂不可用，请重试')
  return result.value
}

function large() { return wx.getStorageSync(largeKey) === true }
function setLarge(value) { wx.setStorageSync(largeKey, value) }
function requestId() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) }
function inDevelopment() { wx.showToast({ title: '该服务暂未开放', icon: 'none' }) }

async function photoData(paths) {
  if (!paths.length) return null
  let path = paths[0]
  const fs = wx.getFileSystemManager()
  if (fs.statSync(path).size > 340 * 1024) {
    const compressed = await new Promise((resolve, reject) => wx.compressImage({
      src: path, quality: 62, compressedWidth: 1280, success: resolve, fail: reject
    }))
    path = compressed.tempFilePath
  }
  if (fs.statSync(path).size > 340 * 1024) throw new Error('照片过大，请选择较小的图片')
  return fs.readFileSync(path, 'base64')
}

module.exports = { call, large, setLarge, requestId, photoData, inDevelopment }
