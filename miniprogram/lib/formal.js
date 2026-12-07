const config = require('./formal-config')
let initialized = false
const largeKey = 'binhe.garden.formal.large'
// Base64 expands this to about 86 KiB, leaving room for the form fields.
const maxPhotoBytes = 64 * 1024
const photoSizes = [
  { edge: 1280, quality: 65 },
  { edge: 900, quality: 52 },
  { edge: 640, quality: 42 },
  { edge: 400, quality: 35 }
]

async function call(action, data = {}) {
  if (!initialized) {
    const version = typeof wx.getAccountInfoSync === 'function' ? wx.getAccountInfoSync().miniProgram?.envVersion : ''
    const env = version === 'release' ? config.releaseEnv : config.previewEnv
    if (!env || (version === 'release' && env === config.previewEnv)) throw new Error('当前版本尚未连接社区服务')
    wx.cloud.init({ env })
    initialized = true
  }
  let response
  try {
    response = await wx.cloud.callFunction({ name: 'community', data: { action, data } })
  } catch (error) {
    if (data.photo && /data exceed(?:s|ed)? max(?:imum)? size/i.test(error.errMsg || error.message || '')) {
      throw new Error('照片超过微信上传限制，请换一张较小的照片，或移除照片后提交')
    }
    throw unconfirmedResponse(error.message)
  }
  const result = response?.result
  if (!result) throw unconfirmedResponse()
  if (!result.ok) throw new Error(result.message || '社区服务暂不可用，请重试')
  return result.value
}

function unconfirmedResponse(message) {
  const error = new Error(message || '暂未收到社区服务的响应，请检查网络后重试')
  error.code = 'RESPONSE_UNCONFIRMED'
  return error
}

function large() { return wx.getStorageSync(largeKey) === true }
function setLarge(value) { wx.setStorageSync(largeKey, value) }
function requestId() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) }
function inDevelopment() { wx.showToast({ title: '该服务暂未开放', icon: 'none' }) }

async function photoData(paths) {
  if (!paths.length) return null
  const [path] = paths
  const fs = wx.getFileSystemManager()

  try {
    if (fs.statSync(path).size <= maxPhotoBytes) return fs.readFileSync(path, 'base64')
    const image = await new Promise((resolve, reject) => wx.getImageInfo({ src: path, success: resolve, fail: reject }))
    const dimension = image.width >= image.height ? 'compressedWidth' : 'compressedHeight'
    const longEdge = Math.max(image.width, image.height)
    for (let index = 0; index < photoSizes.length; index++) {
      const { edge, quality } = photoSizes[index]
      const compressed = await new Promise((resolve, reject) => {
        const options = { src: path, quality, success: resolve, fail: reject }
        options[dimension] = Math.min(edge, longEdge)
        wx.compressImage(options)
      })
      if (fs.statSync(compressed.tempFilePath).size <= maxPhotoBytes) {
        return fs.readFileSync(compressed.tempFilePath, 'base64')
      }
    }
  } catch {
    throw new Error('照片处理失败，请重新选一张照片，或移除照片后提交')
  }
  throw new Error('照片压缩后仍然太大，请换一张较小的照片，或移除照片后提交')
}

module.exports = { call, large, setLarge, requestId, photoData, inDevelopment }
