/* Browser adapter for the repository's unchanged Page modules and WXML trees. */
const source = window.NativeSource
const pageRoot = document.getElementById('native-page')
const modal = document.getElementById('native-dialog')
const globals = { globalData: { neighborEntry: null } }
const pageStack = []
const localFiles = new Map()
const originalDataset = new WeakMap()
let page
let scheduled = false
let toastTimer
let swiperTimer
let sequence = 0
let pullStart = null

function evaluate(value, scope) {
  if (typeof value !== 'string') return value
  const single = /^{{((?:(?!}})[\s\S])*?)}}$/.exec(value)
  if (single) return source.expressions[single[1].trim()]?.(scope)
  return value.replace(/{{([\s\S]*?)}}/g, (_, key) => source.expressions[key.trim()]?.(scope) ?? '')
}

function toast(title) {
  const element = document.getElementById('native-toast')
  clearTimeout(toastTimer)
  element.textContent = title
  element.hidden = false
  toastTimer = setTimeout(() => { element.hidden = true }, 3200)
}

function dialog(options) {
  modal.close()
  modal.replaceChildren()
  const heading = document.createElement('h2')
  heading.textContent = options.title || ''
  const content = document.createElement('p')
  content.textContent = options.content || ''
  modal.append(heading, content)
  const actions = document.createElement('div')
  actions.className = 'native-dialog-actions'
  const finish = confirm => {
    const entered = modal.querySelector('textarea')?.value || ''
    modal.close()
    options.success?.({ confirm, cancel: !confirm, content: entered })
    options.complete?.({ confirm, cancel: !confirm, content: entered })
  }
  if (options.editable) {
    const input = document.createElement('textarea')
    input.placeholder = options.placeholderText || ''
    input.value = options.content || ''
    content.textContent = ''
    modal.append(input)
  }
  if (options.showCancel !== false) actions.append(makeButton(options.cancelText || '取消', () => finish(false)))
  actions.append(makeButton(options.confirmText || '确认', () => finish(true)))
  modal.append(actions)
  modal.oncancel = event => { event.preventDefault(); finish(false) }
  modal.showModal()
}

function makeButton(text, action) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = text
  button.onclick = action
  return button
}

function normalize(base, request) {
  const parts = (request.startsWith('.') ? base.slice(0, base.lastIndexOf('/') + 1) + request : request).split('/')
  const result = []
  for (const part of parts) {
    if (part === '..') result.pop()
    else if (part && part !== '.') result.push(part)
  }
  return result.join('/').replace(/\.js$/, '') + '.js'
}

function loadPage(route) {
  const cache = new Map()
  let definition
  function requireModule(id) {
    if (cache.has(id)) return cache.get(id).exports
    const factory = source.modules[id]
    if (!factory) throw new Error('缺少页面模块 ' + id)
    const module = { exports: {} }
    cache.set(id, module)
    factory(request => requireModule(normalize(id, request)), module, module.exports,
      value => { definition = value }, wx, () => globals, () => pageStack)
    return module.exports
  }
  requireModule(route + '.js')
  if (!definition) throw new Error('页面未注册')
  const instance = { ...definition, data: structuredClone(definition.data || {}), route }
  instance.setData = (updates, complete) => {
    for (const [key, value] of Object.entries(updates)) {
      const keys = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      let target = instance.data
      for (const segment of keys.slice(0, -1)) target = target[segment] ??= {}
      target[keys.at(-1)] = value
    }
    if (page === instance) queueRender()
    if (complete) queueMicrotask(complete)
  }
  return instance
}

function queueRender() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => { scheduled = false; render() })
}

function eventFor(element, detail = {}, native) {
  const dataset = { ...element.dataset, ...originalDataset.get(element) }
  return { detail, currentTarget: { dataset }, target: { dataset },
    touches: native?.touches, changedTouches: native?.changedTouches }
}

function callHandler(name, element, detail, native) {
  const handler = page?.[name]
  if (!handler) return
  try { Promise.resolve(handler.call(page, eventFor(element, detail, native))).catch(error => toast(error.message)) }
  catch (error) { toast(error.message) }
}

function children(nodes, scope, parent, templates, prefix = '') {
  let chain = false
  for (let index = 0; index < nodes.length; index++) {
    const item = nodes[index]
    const attributes = item.attributes || {}
    if ('wx:if' in attributes) chain = !!evaluate(attributes['wx:if'], scope)
    else if ('wx:elif' in attributes) {
      if (chain) continue
      chain = !!evaluate(attributes['wx:elif'], scope)
      if (!chain) continue
    } else if ('wx:else' in attributes) {
      if (chain) continue
      chain = true
    } else chain = false
    if ('wx:if' in attributes && !chain && !('wx:for' in attributes)) continue
    renderNode(item, scope, parent, templates, prefix + '.' + index)
  }
}

function renderNode(item, scope, parent, templates, id, inLoop = false) {
  if ('text' in item) { parent.append(document.createTextNode(evaluate(item.text, scope) ?? '')); return }
  const attributes = item.attributes
  if (item.tag === 'import' || (item.tag === 'template' && attributes.name)) return
  if ('wx:for' in attributes && !inLoop) {
    const entries = evaluate(attributes['wx:for'], scope) || []
    Array.from(entries).forEach((value, index) => renderNode(item, {
      ...scope, [attributes['wx:for-item'] || 'item']: value, [attributes['wx:for-index'] || 'index']: index,
    }, parent, templates, id + '-' + index, true))
    return
  }
  if ('wx:if' in attributes && !evaluate(attributes['wx:if'], scope)) return
  if (item.tag === 'block') { children(item.children, scope, parent, templates, id); return }
  if (item.tag === 'template') {
    children(templates[evaluate(attributes.is, scope)] || [], { ...scope, ...evaluate(attributes.data, scope) }, parent, templates, id)
    return
  }
  const tag = { image: 'img', switch: 'input', picker: 'div', map: 'div' }[item.tag] || item.tag
  const element = document.createElement(tag)
  originalDataset.set(element, {})
  element.dataset.nativeId = id
  for (const [name, raw] of Object.entries(attributes)) {
    if (/^(wx:|bind|catch)/.test(name) || ['range', 'range-key', 'mode', 'value', 'checked', 'markers'].includes(name)) continue
    const value = evaluate(raw, scope)
    if (name.startsWith('data-')) originalDataset.get(element)[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value
    if (value === undefined || value === null || value === false) continue
    if (name === 'disabled' && value) element.disabled = true
    else if (['class', 'style', 'src', 'id', 'placeholder', 'maxlength', 'type', 'name', 'role'].includes(name)
      || name.startsWith('aria-') || name.startsWith('data-')) {
      element.setAttribute(name, String(value).replace(/(-?\d*\.?\d+)rpx\b/g, 'calc($1 * var(--rpx))'))
    }
  }
  if (item.tag === 'image') {
    element.alt = attributes['aria-label'] || ''
    element.style.objectFit = attributes.mode === 'aspectFit' ? 'contain' : 'cover'
    if (attributes.binderror) element.addEventListener('error', event => callHandler(attributes.binderror, element, {}, event))
  }
  if (item.tag === 'button') element.type = 'button'
  if (item.tag === 'button' && attributes['open-type'] === 'getPhoneNumber') {
    element.addEventListener('click', () => toast('请在资料中填写联系电话'))
  }
  if (item.tag === 'input' || item.tag === 'textarea') {
    element.value = evaluate(attributes.value, scope) ?? ''
    element.addEventListener('input', event => callHandler(attributes.bindinput, element, { value: event.target.value }, event))
    if (attributes.bindconfirm) element.addEventListener('keydown', event => {
      if (event.key === 'Enter') callHandler(attributes.bindconfirm, element, { value: element.value }, event)
    })
    if (evaluate(attributes.focus, scope)) queueMicrotask(() => element.focus({ preventScroll: true }))
  }
  if (item.tag === 'switch') {
    element.type = 'checkbox'
    element.checked = !!evaluate(attributes.checked, scope)
    element.addEventListener('change', () => callHandler(attributes.bindchange, element, { value: element.checked }))
  }
  if (item.tag === 'picker') picker(element, item, scope, templates, id)
  else if (item.tag === 'map') renderMap(element, attributes, scope)
  else children(item.children, scope, element, templates, id)
  if (item.tag === 'swiper') {
    element.classList.add('native-swiper')
    if (evaluate(attributes.vertical, scope)) element.classList.add('vertical')
  }
  for (const [attribute, eventType] of Object.entries({ bindtap: 'click', catchtap: 'click',
    bindtouchstart: 'touchstart', bindtouchend: 'touchend', bindtouchcancel: 'touchcancel' })) {
    if (!attributes[attribute]) continue
    element.addEventListener(eventType, event => {
      if (attribute.startsWith('catch')) event.stopPropagation()
      callHandler(evaluate(attributes[attribute], scope), element, {}, event)
    })
  }
  parent.append(element)
}

function picker(element, item, scope, templates, id) {
  const attributes = item.attributes
  const range = evaluate(attributes.range, scope) || []
  const value = evaluate(attributes.value, scope)
  element.classList.add('native-picker')
  const mode = attributes.mode
  if (mode === 'multiSelector') {
    children(item.children, scope, element, templates, id)
    const trigger = makeButton('', () => {
      modal.close()
      modal.replaceChildren()
      const heading = document.createElement('h2'); heading.textContent = '选择房屋'
      const columns = document.createElement('div'); columns.className = 'native-picker multi'
      let selection = [...(value || [0, 0, 0])]
      function drawColumns() {
        const currentRange = page.data.range || range
        columns.replaceChildren()
        currentRange.forEach((column, index) => {
          const select = document.createElement('select')
          select.ariaLabel = ['幢', '单元', '室号'][index] || '选项'
          for (const [number, title] of column.entries()) {
            const option = document.createElement('option')
            option.value = number; option.textContent = title; select.append(option)
          }
          select.value = selection[index] || 0
          select.onchange = () => {
            callHandler(attributes.bindcolumnchange, element, { column: index, value: Number(select.value) })
            selection = [...page.data.selection]
            drawColumns()
          }
          columns.append(select)
        })
      }
      drawColumns()
      const actions = document.createElement('div'); actions.className = 'native-dialog-actions'
      const cancel = () => { modal.close(); callHandler(attributes.bindcancel, element, {}) }
      actions.append(makeButton('取消', cancel), makeButton('确定', () => {
        modal.close()
        callHandler(attributes.bindchange, element, { value: selection })
      }))
      modal.oncancel = event => { event.preventDefault(); cancel() }
      modal.append(heading, columns, actions)
      modal.showModal()
    })
    trigger.className = 'native-picker-trigger'
    trigger.ariaLabel = '选择幢、单元和室号'
    element.append(trigger)
    return
  }
  children(item.children, scope, element, templates, id)
  const control = document.createElement(mode === 'date' || mode === 'time' ? 'input' : 'select')
  control.ariaLabel = attributes['aria-label'] || element.textContent.trim()
  control.disabled = !!evaluate(attributes.disabled, scope)
  if (control.tagName === 'INPUT') {
    control.type = mode; control.value = value || ''
    if (attributes.start) control.min = evaluate(attributes.start, scope) || ''
  } else {
    const empty = document.createElement('option')
    empty.value = ''; empty.textContent = '请选择'; control.append(empty)
    range.forEach((entry, index) => {
      const option = document.createElement('option')
      option.value = index; option.textContent = attributes['range-key'] ? entry[attributes['range-key']] : entry
      control.append(option)
    })
    control.value = element.querySelector('.placeholder') ? '' : value ?? ''
  }
  control.onchange = () => callHandler(attributes.bindchange, element, { value: control.value })
  element.append(control)
}

function renderMap(element, attributes, scope) {
  // The user deferred the Web map until a provider key is available.
  // Preserve the mini program's existing unavailable-map branch.
  const current = page
  queueMicrotask(() => { if (page === current) callHandler(attributes.binderror, element, {}) })
}

function render() {
  if (!page) return
  const current = source.pages[page.route]
  const active = document.activeElement
  const focusId = pageRoot.contains(active) ? active.dataset.nativeId : null
  const selection = focusId && (active.tagName === 'TEXTAREA' || ['text', 'search', 'url', 'tel', 'password'].includes(active.type))
    ? [active.selectionStart, active.selectionEnd] : null
  const scrollPositions = Array.from(pageRoot.querySelectorAll('.native-swiper')).map(element => [element.scrollLeft, element.scrollTop])
  pageRoot.replaceChildren()
  children(current.tree, page.data, pageRoot, current.templates)
  if (focusId) {
    const target = pageRoot.querySelector('[data-native-id="' + CSS.escape(focusId) + '"]')
    target?.focus({ preventScroll: true })
    if (selection && target?.setSelectionRange && target.type !== 'number') target.setSelectionRange(...selection)
  }
  Array.from(pageRoot.querySelectorAll('.native-swiper')).forEach((element, index) => {
    element.scrollLeft = scrollPositions[index]?.[0] || 0
    element.scrollTop = scrollPositions[index]?.[1] || 0
  })
}

async function visit(url, mode = 'push') {
  const normalized = new URL(url, 'https://local')
  const route = normalized.pathname.replace(/^\//, '')
  if (!source.pages[route]) { toast('页面路径无效'); return }
  page?.onHide?.()
  if (mode === 'tab') {
    for (const item of pageStack) item.onUnload?.()
    pageStack.length = 0
  } else if (mode === 'replace') pageStack.pop()?.onUnload?.()
  page = loadPage(route)
  pageStack.push(page)
  document.getElementById('page-style').textContent = source.pages[route].css
  document.getElementById('native-title').textContent = source.pages[route].config.navigationBarTitleText
  const tab = source.tabs.some(item => item.pagePath === route)
  document.getElementById('native-tabs').hidden = !tab
  document.body.classList.toggle('native-has-tabs', tab)
  document.getElementById('native-back').style.visibility = tab ? 'hidden' : 'visible'
  for (const element of document.querySelectorAll('#native-tabs button')) {
    const selected = element.dataset.path === route
    element.setAttribute('aria-current', String(selected))
    const configuration = source.tabs.find(tab => tab.pagePath === element.dataset.path)
    element.querySelector('img').src = '/' + (selected ? configuration.selectedIconPath : configuration.iconPath)
  }
  history.replaceState(null, '', '#' + normalized.pathname + normalized.search)
  render()
  window.scrollTo(0, 0)
  const current = page
  try {
    await current.onLoad?.(Object.fromEntries(normalized.searchParams))
    if (current === page) await current.onShow?.()
  }
  catch (error) { toast(error.message) }
}

function back({ delta = 1, fail } = {}) {
  if (pageStack.length < 2) {
    if (fail) return fail()
    return visit('/pages/home/index', 'tab')
  }
  const count = Math.min(delta, pageStack.length - 1)
  for (let index = 0; index < count; index++) pageStack.pop()?.onUnload?.()
  page = pageStack.pop()
  const previous = page
  // Retain the previous instance so form selections and tab state survive returning.
  pageStack.push(previous)
  document.getElementById('page-style').textContent = source.pages[page.route].css
  document.getElementById('native-title').textContent = source.pages[page.route].config.navigationBarTitleText
  const tab = source.tabs.some(item => item.pagePath === page.route)
  document.getElementById('native-tabs').hidden = !tab
  document.body.classList.toggle('native-has-tabs', tab)
  document.getElementById('native-back').style.visibility = tab ? 'hidden' : 'visible'
  history.replaceState(null, '', '#/' + page.route)
  render()
  page.onShow?.()
}

async function chooseFiles(options, accept, image) {
  const input = document.createElement('input')
  input.type = 'file'; input.accept = accept; input.multiple = options.count > 1
  input.oncancel = () => options.fail?.({ errMsg: 'cancel' })
  input.onchange = async () => {
    const files = []
    for (const file of Array.from(input.files).slice(0, options.count || 1)) {
      let bytes = new Uint8Array(await file.arrayBuffer())
      let mime = file.type
      if (image) {
        const bitmap = await createImageBitmap(file)
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale)
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        let blob
        for (const quality of [.8, .6, .4, .2]) {
          blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
          if (blob.size <= 64000) break
        }
        bytes = new Uint8Array(await blob.arrayBuffer()); mime = 'image/jpeg'
      }
      const blob = new Blob([bytes], { type: mime })
      const url = URL.createObjectURL(blob)
      localFiles.set(url, { bytes, mime, name: file.name })
      files.push({ path: url, tempFilePath: url, size: bytes.length, name: file.name })
    }
    options.success?.(image ? { tempFiles: files } : { tempFiles: files })
  }
  input.click()
}

const wx = {
  cloud: {
    init() {},
    async callFunction({ data }) {
      const response = await fetch('/api/community', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      if (response.status === 401) { location.href = '/login'; throw new Error('请先登录') }
      return { result: await response.json() }
    },
  },
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync(key) { try { return JSON.parse(localStorage.getItem(key)) } catch { return undefined } },
  setStorageSync(key, value) { localStorage.setItem(key, JSON.stringify(value)) },
  navigateTo({ url, fail }) { visit(url).catch(fail) },
  redirectTo({ url }) { visit(url, 'replace') },
  switchTab({ url }) { visit(url, 'tab') },
  navigateBack(options) { back(options) },
  setNavigationBarTitle({ title }) { document.getElementById('native-title').textContent = title },
  showToast({ title }) { toast(title) },
  showModal: dialog,
  stopPullDownRefresh() {},
  hideKeyboard() { document.activeElement?.blur() },
  pageScrollTo({ scrollTop = 0 }) { window.scrollTo({ top: scrollTop, behavior: 'smooth' }) },
  chooseMedia(options) { chooseFiles(options, 'image/*', true).catch(error => options.fail?.({ errMsg: error.message })) },
  chooseMessageFile(options) { chooseFiles(options, '.pdf,.docx', false).catch(error => options.fail?.({ errMsg: error.message })) },
  getFileSystemManager() {
    return {
      statSync(file) { return { size: localFiles.get(file)?.bytes.length || 0 } },
      readFileSync(file, encoding) {
        const bytes = localFiles.get(file)?.bytes
        if (!bytes) throw new Error('照片已失效，请重新选择')
        if (encoding === 'base64') {
          let binary = ''
          for (const byte of bytes) binary += String.fromCharCode(byte)
          return btoa(binary)
        }
        return bytes.buffer
      },
      readFile({ filePath, encoding, success, fail }) {
        try { success({ data: this.readFileSync(filePath, encoding) }) } catch (error) { fail?.(error) }
      },
      unlink({ filePath, complete }) { localFiles.delete(filePath); complete?.() },
      copyFile({ srcPath, destPath, success }) { localFiles.set(destPath, localFiles.get(srcPath)); success?.() },
    }
  },
  getImageInfo({ src, success, fail }) {
    const image = new Image(); image.onload = () => success({ width: image.width, height: image.height }); image.onerror = fail; image.src = src
  },
  async compressImage({ src, quality, compressedWidth, compressedHeight, success, fail }) {
    try {
      const image = await createImageBitmap(new Blob([localFiles.get(src).bytes]))
      const scale = Math.min(1, compressedWidth ? compressedWidth / image.width : compressedHeight / image.height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale)
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality / 100))
      const url = URL.createObjectURL(blob)
      localFiles.set(url, { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg' })
      success({ tempFilePath: url })
    } catch (error) { fail?.(error) }
  },
  env: { USER_DATA_PATH: 'web-files' },
  previewImage({ urls, current }) {
    modal.close(); modal.replaceChildren()
    const list = document.createElement('div'); list.className = 'native-photo-list'
    for (const url of urls) { const image = document.createElement('img'); image.src = url; image.alt = '照片'; list.append(image) }
    modal.append(list, makeButton('关闭', () => modal.close())); modal.showModal()
    if (current) list.children[urls.indexOf(current)]?.scrollIntoView({ block: 'nearest', inline: 'center' })
  },
  async request({ url, method = 'GET', header, data, success, fail }) {
    try { const result = await fetch(url, { method, headers: header, body: method === 'GET' ? undefined : data }); success?.({ statusCode: result.status, data: await result.text() }) }
    catch (error) { fail?.(error) }
  },
  downloadFile({ url, success, fail }) { fetch(url).then(result => {
    if (!result.ok) throw new Error('附件无法打开')
    success?.({ statusCode: result.status, tempFilePath: url })
  }).catch(fail) },
  openDocument({ filePath }) { window.open(filePath, '_blank', 'noopener') },
  makePhoneCall({ phoneNumber }) { location.href = 'tel:' + phoneNumber },
  setClipboardData({ data, success, fail }) { navigator.clipboard.writeText(data).then(() => { toast('已复制'); success?.() }).catch(fail) },
  getNetworkType({ success }) { success({ networkType: navigator.onLine ? 'wifi' : 'none' }) },
  onNetworkStatusChange(handler) {
    handler.webListener = () => handler({ isConnected: navigator.onLine })
    addEventListener('online', handler.webListener); addEventListener('offline', handler.webListener)
  },
  offNetworkStatusChange(handler) { removeEventListener('online', handler.webListener); removeEventListener('offline', handler.webListener) },
  openPrivacyContract() { dialog({ title: '个人信息使用', content: '账号、房屋关系、联系电话和所提交的内容用于小区服务。工单及照片按账号角色授权访问。', showCancel: false }) },
}

for (const tab of source.tabs) {
  const control = makeButton('', () => visit('/' + tab.pagePath, 'tab'))
  control.dataset.path = tab.pagePath
  const image = document.createElement('img'); image.src = '/' + tab.iconPath; image.alt = ''
  const label = document.createElement('span'); label.textContent = tab.text
  control.append(image, label)
  document.getElementById('native-tabs').append(control)
}
document.getElementById('native-back').onclick = () => back()
document.getElementById('native-refresh').onclick = () => {
  modal.close()
  modal.replaceChildren(
    makeButton('刷新当前页面', () => {
      modal.close()
      const refresh = page?.onPullDownRefresh || page?.refresh || page?.onShow
      Promise.resolve(refresh?.call(page)).catch(error => toast(error.message))
    }),
    makeButton('退出登录', async () => {
      const result = await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      if (result.ok) location.href = '/login'
      else toast('退出失败，请稍后重试')
    }),
    makeButton('关闭', () => modal.close()),
  )
  modal.showModal()
}
addEventListener('touchstart', event => {
  const enabled = page && source.pages[page.route].config.enablePullDownRefresh
  pullStart = enabled && scrollY <= 0 && event.touches.length === 1 ? event.touches[0].clientY : null
}, { passive: true })
addEventListener('touchend', event => {
  if (pullStart !== null && event.changedTouches[0]?.clientY - pullStart > 85) {
    Promise.resolve(page?.onPullDownRefresh?.()).catch(error => toast(error.message))
  }
  pullStart = null
}, { passive: true })
swiperTimer = setInterval(() => {
  const swiper = pageRoot.querySelector('.native-swiper')
  if (!swiper || page?.data.autoplayMessages === false || swiper.children.length < 2) return
  const vertical = swiper.classList.contains('vertical')
  const size = vertical ? swiper.clientHeight : swiper.clientWidth
  const offset = vertical ? swiper.scrollTop : swiper.scrollLeft
  const next = (Math.round(offset / size) + 1) % swiper.children.length
  swiper.scrollTo({ [vertical ? 'top' : 'left']: next * size, behavior: 'smooth' })
}, 6000)
fetch('/api/session').then(async response => {
  if (!response.ok) { location.href = '/login'; return }
  const account = await response.json()
  if (account.role === 'admin') { location.href = '/login'; return }
  if (account.role === 'office' && innerWidth >= 900 && !location.hash) { location.href = '/workbench'; return }
  const route = location.hash.slice(1)
  await visit(route.startsWith('/pages/') ? route : '/pages/home/index', 'tab')
}).catch(error => toast(error.message))
