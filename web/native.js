/* Browser adapter for the repository's unchanged Page modules and WXML trees. */
const source = window.NativeSource
// Resolve the Web illustrations before assigning src to avoid downloading both versions.
const scenery = new Map([
  ['/assets/binbin-river.jpg', '/assets/binhe-river.webp'],
  ['/assets/river-clear.jpg', '/assets/binhe-river.webp'],
  ['/assets/river-aid.jpg', '/assets/binhe-river.webp'],
  ['/assets/river-neighbors.jpg', '/assets/binhe-garden.webp'],
  ['/assets/club-river-pavilion.jpg', '/assets/binhe-pavilion.webp'],
  ['/assets/pavilion.jpg', '/assets/binhe-pavilion.webp'],
  ['/assets/plants-notices.jpg', '/assets/binhe-garden.webp']
])
const pageRoot = document.getElementById('native-page')
const modal = document.getElementById('native-dialog')
const globals = { globalData: { neighborEntry: null } }
const pageStack = []
const mainPages = new Map()
const localFiles = new Map()
const originalDataset = new WeakMap()
let page
let scheduled = false
let toastTimer
let swiperTimer
let pullStart = null
let historyReady = false
let restoringHistory = false
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let composingField = null

let navigationOrigin
let currentTransition
const routeEase = 'cubic-bezier(.2,.78,.23,1)'
pageRoot.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button || reducedMotion.matches) return
  const origin = { button, rect: button.getBoundingClientRect() }
  navigationOrigin = origin
  // A microtask can run between capture and the target click handler.
  setTimeout(() => { if (navigationOrigin === origin) navigationOrigin = null }, 0)
}, true)

function turnPage(kind, rect, update) {
  const root = document.documentElement
  currentTransition?.skipTransition()
  root.dataset.turn = kind
  if (rect) {
    const edge = [rect.top, innerWidth - rect.right, innerHeight - rect.bottom, rect.left]
    root.style.setProperty('--turn-inset', edge.map(v => Math.max(0,v) + 'px').join(' '))
  }
  // Snapshot only the synchronous route swap. Network responses stay live.
  let pending
  const transition = document.startViewTransition(() => { pending = update() })
  currentTransition = transition
  // Resizing while the old snapshot is captured cancels animation, not navigation.
  if (!window.desktopPanel) transition.ready.catch(error => {
    if (!['AbortError','InvalidStateError'].includes(error.name)) console.error(error)
  })
  transition.finished.finally(() => {
    if (currentTransition !== transition) return
    currentTransition = null
    delete root.dataset.turn
    root.style.removeProperty('--turn-inset')
  })
  return transition.updateCallbackDone.then(() => pending)
}

function flyToTitle(button) {
  const grid = button.closest('.service-grid')
  const icons = grid ? [...grid.querySelectorAll('.service-icon-wrap')] : [button]
  const positions = icons.map(icon => icon.getBoundingClientRect())
  const copies = icons.map(icon => {
    const copy = document.createElement('div')
    copy.className = 'route-glyph'
    copy.inert = true
    copy.setAttribute('aria-hidden','true')
    if (grid) {
      const style = getComputedStyle(icon)
      copy.style.background = style.backgroundColor
      const glyph = getComputedStyle(icon.querySelector('img'))
      copy.style.setProperty('--ink', glyph.backgroundColor)
      copy.style.setProperty('--shape', glyph.maskImage)
    } else copy.textContent = '+'
    return copy
  })
  return () => {
    const title = document.getElementById('native-title').getBoundingClientRect()
    copies.forEach((copy,i) => {
      const r = positions[i]
      const x = r.left + r.width/2 - 24
      const y = r.top + r.height/2 - 24
      const target = title.width ? title.left - 30 : innerWidth/2
      const dx = (grid ? innerWidth/2 + (i-(copies.length-1)/2)*32 : target) - x - 24
      const dy = (title.height ? title.top + title.height/2 : 26) - y - 24
      copy.style.left = x + 'px'
      copy.style.top = y + 'px'
      document.body.append(copy)
      const animation = copy.animate([
        { transform:'none', opacity:1 },
        { transform:'translate('+dx*.55+'px,'+dy*.52+'px) scale('+(grid ? .82 : 1.17)+')', offset:.38 },
        { transform:'translate('+dx+'px,'+dy+'px) scale(.52)', opacity:1, offset:.8 },
        { transform:'translate('+dx+'px,'+dy+'px) scale(.35)', opacity:0 }
      ], {duration: grid ? 260 : 320, delay:i*32, fill:'both', easing:routeEase})
      animation.onfinish = animation.oncancel = () => copy.remove()
    })
  }
}

function animateNavigation(direction) {
  if (reducedMotion.matches || !pageRoot.animate) return
  pageRoot.getAnimations().forEach(animation => animation.cancel())
  // Only fade the root. A transformed root would also move fixed action bars.
  pageRoot.animate([{ opacity: .38 }, { opacity: 1 }], { duration: 190, easing: 'ease-out' })
}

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
  modal.oncancel = null
  modal.replaceChildren()
  modal.dataset.sheet=String(!window.desktopPanel && /^退出.*小组/.test(options.title))
  modal.setAttribute('aria-label', options.title || '提示')
  const heading = document.createElement('h2')
  heading.textContent = options.title || ''
  heading.tabIndex = -1
  heading.autofocus = !options.editable
  const content = document.createElement('p')
  content.textContent = options.content || ''
  modal.append(heading, content)
  const actions = document.createElement('div')
  actions.className = 'native-dialog-actions'
  const finish = confirm => {
    const entered = modal.querySelector('textarea')?.value || ''
    if(!window.desktopPanel && confirm && options.editable && !entered.trim()){
      const input=modal.querySelector('textarea')
      clearFieldAlert(modal)
      fieldAlert(modal,[input],'请填写原因，限 160 字')
      input.oninput=()=>clearFieldAlert(modal)
      input.focus()
      return
    }
    modal.close()
    const result = { confirm, cancel: !confirm, content: entered }
    try { Promise.resolve(options.success?.(result)).catch(error => toast(error.message)) }
    catch (error) { toast(error.message) }
    options.complete?.(result)
  }
  if (options.editable) {
    const input = document.createElement('textarea')
    input.placeholder = options.placeholderText || ''
    input.ariaLabel = options.placeholderText || options.title || '填写内容'
    input.maxLength = 160
    input.rows = 4
    input.value = options.content || ''
    content.textContent = ''
    modal.append(input)
  }
  if (options.showCancel !== false) actions.append(makeButton(options.cancelText || '取消', () => finish(false)))
  actions.append(makeButton(options.confirmText || '确认', () => finish(true)))
  modal.append(actions)
  modal.oncancel = event => { event.preventDefault(); finish(false) }
  modal.showModal()
  if (options.editable) modal.querySelector('textarea').focus()
  else { heading.focus({ preventScroll: true }); modal.scrollTop = 0 }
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

// One neighborhood visit owns its reads. A refresh replaces the whole generation
// so a late prefetch cannot overwrite a successful mutation or a new session.
function neighborhoodBoards(instance) {
  let boards = new Map()
  let role
  function read(tab, mine) {
    const key = tab === 'aid' && mine ? 'mine' : tab
    const previous = boards.get(key)
    if (previous?.pending || Date.now() - previous?.time < 15000) return previous
    const entry = { pending: true, snapshot: previous?.snapshot }
    boards.set(key, entry)
    entry.ready = role.then(value => instance.readBoard(tab, mine, value)).then(result => {
      entry.snapshot = result
      entry.time = Date.now()
      return result
    }).finally(() => { entry.pending = false })
    return entry
  }
  return {
    open(tab, mine, switching) {
      if (!switching || !role) {
        // Carry only completed snapshots into a fresh generation, never old pending requests.
        boards = new Map([...boards].filter(([,entry])=>entry.snapshot).map(([key,entry])=>[key,{snapshot:entry.snapshot}]))
        role = wx.cloud.callFunction({ data: { action: 'session', data: {} } }).then(({ result }) => {
          if (!result.ok) throw new Error(result.message)
          return result.value.role
        })
        const selected = read(tab, mine)
        for (const other of ['feed', 'aid', 'clubs']) {
          if (other !== tab) read(other, false).ready.catch(() => {})
        }
        return selected
      }
      return read(tab, mine)
    }
  }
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
  if (route === 'pages/neighbors/index') instance.webBoards = neighborhoodBoards(instance)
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
  const owner = page
  if(['addPhoto','removePhoto','save','publish','retryPending'].includes(name))owner.uploadFailure=''
  if(['pickIssue','pickPlace','pickNoticeKind','toggleExpiry','pickNoticeStartDate'].includes(name))owner.formError=null
  const likedId = name === 'like' && !page.data.pending && !element.classList.contains('liked') && element.dataset.id
  try {
    Promise.resolve(handler.call(page, eventFor(element, detail, native))).then(() => {
      if (likedId && page === owner) buttonMotion.burst(pageRoot.querySelector('.post-action.liked[data-id="' + CSS.escape(likedId) + '"]'))
    }).catch(error => toast(error.message))
  }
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

const switchStarts = new WeakMap()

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
    if (value === undefined || value === null || (value === false && !name.startsWith('aria-'))) continue
    if (name === 'src' && item.tag === 'image' && scenery.has(value)) element.src = scenery.get(value)
    else if (name === 'disabled' && value) element.disabled = true
    else if (['class', 'style', 'src', 'id', 'placeholder', 'maxlength', 'type', 'name', 'role'].includes(name)
      || name.startsWith('aria-') || name.startsWith('data-')) {
      element.setAttribute(name, String(value).replace(/(-?\d*\.?\d+)rpx\b/g, 'calc($1 * var(--rpx))'))
    }
  }
  if (item.tag === 'image') {
    element.alt = evaluate(attributes['aria-label'], scope) || ''
    element.style.objectFit = attributes.mode === 'aspectFit' ? 'contain' : 'cover'
    if (attributes.binderror) element.addEventListener('error', event => callHandler(attributes.binderror, element, {}, event))
  }
  if (item.tag === 'button') {
    element.type = 'button'
    if (attributes.loading && ['save','retryPending','issue','publish'].includes(attributes.bindtap)) element.classList.add('submit-motion')
    if (element.classList.contains('result-option')) {
      element.setAttribute('aria-pressed', String(element.classList.contains('chosen')))
    }
  }
  if (item.tag === 'button' && evaluate(attributes.loading, scope)) {
    element.setAttribute('aria-busy', 'true')
  }
  if (item.tag === 'scroll-view' && evaluate(attributes['scroll-y'], scope)) element.classList.add('native-scroll-y')
  if (item.tag === 'button' && attributes['open-type'] === 'getPhoneNumber') {
    element.addEventListener('click', () => toast('请在资料中填写联系电话'))
  }
  if (item.tag === 'input' || item.tag === 'textarea') {
    if (['number', 'digit'].includes(attributes.type)) {
      element.type = 'text'
      element.inputMode = attributes.type === 'digit' ? 'decimal' : 'numeric'
    }
    element.value = evaluate(attributes.value, scope) ?? ''
    element.addEventListener('compositionstart', () => { composingField = element })
    element.addEventListener('compositionend', () => {
      composingField = null
      queueRender()
    })
    element.addEventListener('input', event => callHandler(attributes.bindinput, element, { value: event.target.value }, event))
    if (attributes.bindconfirm) element.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) callHandler(attributes.bindconfirm, element, { value: element.value }, event)
    })
    if (evaluate(attributes.focus, scope)) queueMicrotask(() => element.focus({ preventScroll: true }))
    if (attributes.bindkeyboardheightchange) {
      element.dataset.keyboardHandler = attributes.bindkeyboardheightchange
      element.addEventListener('focus', () => updateKeyboard())
    }
  }
  if (item.tag === 'switch') {
    element.type = 'checkbox'
    element.checked = !!evaluate(attributes.checked, scope)
    // Continue from the same instant across asynchronous page refreshes.
    const starts = switchStarts.get(page) || new Map()
    switchStarts.set(page, starts)
    const elapsed = performance.now() - starts.get(id)
    if (elapsed < 240 && !reducedMotion.matches) {
      element.classList.add('jelly')
      element.style.setProperty('--jelly-delay', -elapsed + 'ms')
    }
    element.addEventListener('change', () => {
      starts.set(id, performance.now())
      callHandler(attributes.bindchange, element, { value: element.checked })
    })
  }
  if (item.tag === 'picker') picker(element, item, scope, templates, id)
  else if (item.tag === 'map') renderMap(element, attributes, scope)
  else children(item.children, scope, element, templates, id)
  if (element.classList.contains('post-action') && attributes.bindtap === 'like') {
    element.querySelector('.post-heart').innerHTML = `
      <svg viewBox="0 0 26 26" focusable="false">
        <path class="heart-body" d="M13 7C9 1 1.8 4 1.8 10.3C1.8 15 7 20 11 22.4Q13 23.6 15 22.4C19 20 24.2 15 24.2 10.3C24.2 4 17 1 13 7Z"/>
        <path class="heart-shine" d="M5.6 10Q5.9 7.7 8 7.5"/>
        <path fill="#ffae32" d="M21 0Q21.6 3.5 25 4Q21.6 4.5 21 8Q20.4 4.5 17 4Q20.4 3.5 21 0Z"/>
      </svg>`.trim()
    const label = element.lastElementChild
    const count = document.createElement('span')
    count.className = 'like-count'
    count.textContent = String(scope.post.likesCount)
    label.replaceChildren('点赞 ', count)
  }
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
      modal.oncancel = null
      modal.setAttribute('aria-label', '选择房屋')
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
    trigger.disabled = !!evaluate(attributes.disabled, scope)
    element.append(trigger)
    return
  }
  children(item.children, scope, element, templates, id)
  const control = document.createElement(mode === 'date' || mode === 'time' ? 'input' : 'select')
  control.ariaLabel = attributes['aria-label'] || element.textContent.trim()
  control.disabled = !!evaluate(attributes.disabled, scope)
  if (control.tagName === 'INPUT') {
    // Keep an unselected date/time empty. Otherwise choosing the suggested
    // default again emits no change event and the required field stays unset.
    control.type = mode; control.value = element.querySelector('.placeholder') ? '' : value || ''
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

// The adapter replaces page nodes on each data update. Compare stable keys so
// typing or polling doesn't replay animations for unchanged content.
function captureChanges() {
  const photos = new Map()
  for (const cell of pageRoot.querySelectorAll('.photo-cell:has(.remove-photo)')) {
    photos.set(cell.querySelector('img')?.src, { cell, rect: cell.getBoundingClientRect() })
  }
  return {
    sheet: pageRoot.querySelector('.bottom-sheet'),
    choice: pageRoot.querySelector('.result-option.chosen')?.dataset.value,
    latest: pageRoot.querySelector('.resident-step-latest, .timeline-row.last')?.textContent,
    heights: new Map([...pageRoot.querySelectorAll('.facility')].map(row => [row.dataset.id, row.offsetHeight])),
    photos
  }
}

function animateChanges(before) {
  const enter = [{ opacity: .4, scale: .96 }, { opacity: 1, scale: 1 }]
  const timing = { duration: 210, easing: 'ease-out' }
  const sheet = pageRoot.querySelector('.bottom-sheet')
  const slide = [{ translate: '0 100%' }, { translate: '0 0' }]
  if (sheet && !before.sheet) sheet.animate(slide, timing)
  if (!sheet && before.sheet) {
    const outgoing = before.sheet
    outgoing.inert = true
    outgoing.classList.add('leaving-sheet')
    document.body.append(outgoing)
    outgoing.animate(slide, { ...timing, direction: 'reverse' }).finished.finally(() => outgoing.remove())
  }
  const choice = pageRoot.querySelector('.result-option.chosen')
  if (choice && before.choice && choice.dataset.value !== before.choice) choice.animate(enter, timing)
  const latest = pageRoot.querySelector('.resident-step-latest, .timeline-row.last')
  if (latest && latest.textContent !== before.latest) latest.animate([{ opacity: .3, translate: '0 8px' }, { opacity: 1, translate: '0 0' }], timing)
  for (const row of pageRoot.querySelectorAll('.facility')) {
    const height = before.heights.get(row.dataset.id)
    if (height && height !== row.offsetHeight) {
      row.animate([{ height: height + 'px', overflow: 'hidden' }, { height: row.offsetHeight + 'px', overflow: 'hidden' }], timing)
    }
  }
  for (const cell of pageRoot.querySelectorAll('.photo-cell:has(.remove-photo)')) {
    if (!before.photos.delete(cell.querySelector('img')?.src)) cell.animate(enter, timing)
  }
  for (const { cell, rect } of before.photos.values()) {
    cell.inert = true
    Object.assign(cell.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px',
      width: rect.width + 'px', height: rect.height + 'px', pointerEvents: 'none' })
    document.body.append(cell)
    cell.animate([{ opacity: 1 }, { opacity: 0, scale: .78 }], timing).finished.finally(() => cell.remove())
  }
}

let classroomSession = false
const roleNames = { resident: '普通住户', office: '物业人员', worker: '维修人员' }
function switchExperience() {
  modal.setAttribute('aria-label','切换体验身份')
  modal.oncancel = null
  const title = document.createElement('h2')
  title.textContent = '切换体验身份'
  const error = document.createElement('p')
  error.setAttribute('role','alert')
  const options = Object.entries(roleNames).map(([role,label]) => {
    const current = role === sessionRole
    const button = makeButton(label + (current ? '　当前 ✓' : ''), async () => {
      for (const option of options) option.disabled = true
      error.textContent = '正在切换…'
      try {
        const response = await fetch('/api/experience-role', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({role}) })
        if (response.status === 401) return window.shellLocation.replace('/login')
        const result = await response.json()
        if (!response.ok) throw new Error(result.error)
        window.shellLocation.replace('/?experience=' + role + (role === 'resident' ? '#/pages/home/index' : '#/pages/me/index'))
      } catch (e) {
        error.textContent = e.message || '切换失败，请重试'
        for (const option of options) option.disabled = option.dataset.role === sessionRole
      }
    })
    button.dataset.role = role
    button.disabled = current
    return button
  })
  modal.replaceChildren(title,...options,error,makeButton('取消',()=>modal.close()))
  modal.showModal()
}
function classroomProfile() {
  const header = pageRoot.querySelector('.me .profile-head')
  if (!header) return
  const button = makeButton('切换体验身份', switchExperience)
  button.className = 'class-switch'
  button.dataset.role = sessionRole
  const current = document.createElement('span')
  current.textContent = roleNames[sessionRole] + '　›'
  button.append(current)
  header.after(button)
  pageRoot.querySelector('[data-name="resident-invites"]')?.remove()
}
let sessionRole
let renderedPage
// Keep the highlight alive when the neighbors template rebuilds its buttons.
function capsuleController() {
  const pill = document.createElement('span')
  pill.className = 'selection-capsule'
  pill.setAttribute('aria-hidden', 'true')
  let index = -1
  let flight
  reducedMotion.addEventListener('change', () => flight?.cancel())
  return (button, previousTransform) => {
    if (!button) {
      flight?.cancel()
      pill.remove()
      index = -1
      return
    }
    if (pill.parentElement === button) return
    const next = Array.from(button.parentElement.children).indexOf(button)
    const move = index >= 0 && next !== index && !reducedMotion.matches && pill.animate
    const current = move ? (previousTransform || getComputedStyle(pill).transform) : 'none'
    button.append(pill)
    if (move) {
      const width = button.offsetWidth
      const matrix = new DOMMatrixReadOnly(current === 'none' ? undefined : current)
      // Activity filters can wrap to two rows or have unequal widths.
      const from = button.parentElement.children[index] || button
      const dx = from.offsetLeft - button.offsetLeft + (from.offsetWidth - width) / 2 + matrix.e
      const dy = from.offsetTop - button.offsetTop + (from.offsetHeight - button.offsetHeight) / 2 + matrix.f
      const vertical = Math.abs(dy) > Math.abs(dx)
      const frame = (offset, x, sx, sy, y) => ({
        offset, transform: 'translate(' + x + 'px,' + y + 'px) scale(' + sx + ',' + sy + ')',
        easing: offset === 0 ? 'cubic-bezier(.32,0,.65,.43)' : 'cubic-bezier(.2,.55,.32,1)'
      })
      flight?.cancel()
      flight = pill.animate([
        frame(0, dx, matrix.a * from.offsetWidth / width, matrix.d, dy),
        frame(.34, dx * .54, vertical ? .92 : 1.22, vertical ? 1.18 : .90, dy * .54),
        frame(.65, -Math.sign(dx) * 3, .94, 1.045, -Math.sign(dy) * 2),
        frame(.84, Math.sign(dx), 1.025, .988, Math.sign(dy)),
        frame(1, 0, 1, 1, 0)
      ], { duration: Math.abs(dx) > width * 1.4 ? 320 : 260 })
    }
    index = next
  }
}
const selectMainCapsule = capsuleController()
const selectNeighborCapsule = capsuleController()
const selectActivityCapsule = capsuleController()

function render() {
  if (!page) return
  if (composingField && document.activeElement === composingField) return
  const before = renderedPage === page && !reducedMotion.matches && pageRoot.animate ? captureChanges() : null
  renderedPage = page
  document.body.classList.toggle('writing-comment', !!page.data.commentId)
  document.body.style.setProperty('--native-keyboard', Math.max(0, Number(page.data.keyboard) || 0) + 'px')
  const current = source.pages[page.route]
  const active = document.activeElement
  const focusId = pageRoot.contains(active) ? active.dataset.nativeId : null
  const selection = focusId && (active.tagName === 'TEXTAREA' || ['text', 'search', 'url', 'tel', 'password'].includes(active.type))
    ? [active.selectionStart, active.selectionEnd] : null
  const scrollPositions = Array.from(pageRoot.querySelectorAll('.native-swiper')).map(element => [element.scrollLeft, element.scrollTop])
  const oldPill = pageRoot.querySelector('.neighbor-tab .selection-capsule, .activity-filter .selection-capsule')
  const previousTransform = oldPill?.getAnimations?.().length ? getComputedStyle(oldPill).transform : null
  pageRoot.replaceChildren()
  children(current.tree, page.data, pageRoot, current.templates)
  if (!window.desktopPanel && classroomSession && page.route === 'pages/me/index') classroomProfile()
  pageRoot.dataset.route=page.route.split('/')[1]
  pageRoot.dataset.section=page.data.tab || page.route.split('/')[1]
  refinePage(page)
  if (!window.desktopPanel) {
    if(page.data.valid && !page.data.loading && page.initialDraft===undefined) page.initialDraft=draftValue(page)
    refinePhone(page)
    phoneLayout(page)
    mobileScreens.render(page,sessionRole)
    if(page.formError) displayPhoneError(page)
  }
  showLiveFeedback(page)
  if (before) animateChanges(before)
  if (page.data.loading) pageRoot.querySelector('.clubs-status, .empty')?.setAttribute('aria-busy', 'true')
  selectNeighborCapsule(pageRoot.querySelector('.neighbor-tab.active'), previousTransform)
  selectActivityCapsule(pageRoot.querySelector('.activity-filter.selected'), previousTransform)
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

async function visit(url, mode = 'push', swapping = false) {
  const normalized = new URL(url, 'https://local')
  if (window.desktopPanel && normalized.pathname === '/pages/home/index') return parent.closeCommunity()
  const route = normalized.pathname.replace(/^\//, '')
  if (!source.pages[route]) { toast('页面路径无效'); return }
  const main = source.tabs.some(item=>item.pagePath===route)
  if (main && mode==='tab' && page?.route===route && !globals.globalData.neighborEntry) {
    window.scrollTo({top:0,behavior:reducedMotion.matches?'instant':'smooth'})
    return
  }
  composingField = null
  const origin = navigationOrigin
  navigationOrigin = null
  let fly
  if (!swapping && origin && !reducedMotion.matches) {
    if (origin.button.matches('.service, .fab')) fly = flyToTitle(origin.button)
    else if (document.startViewTransition && mode === 'push') {
      return turnPage('card', origin.rect, () => visit(url, mode, true))
    }
  }
  if (page) page.scrollTop = scrollY
  page?.onHide?.()
  if (mode === 'tab' || mode === 'history') {
    for (const item of pageStack) if(!mainPages.has(item.route)) item.onUnload?.()
    pageStack.length = 0
  } else if (mode === 'replace') pageStack.pop()?.onUnload?.()
  const restored = main && mainPages.has(route)
  page = restored ? mainPages.get(route) : loadPage(route)
  page.data.mobileWeb = !window.desktopPanel
  if(page.data.mobileWeb && route==='pages/repairs/index' && sessionRole==='worker' && normalized.searchParams.get('filter')==='closed')page.vFilter='closed'
  if(page.data.mobileWeb && route==='pages/repairs/index' && sessionRole==='worker' && normalized.searchParams.get('filter')==='working') page.data.filter='working'
  if(main) mainPages.set(route,page)
  // The card transition snapshots the first render, before activityBoard resolves.
  if (route === 'pages/activities/index') {
    const view = normalized.searchParams.get('view')
    Object.assign(page.data, {
      role: sessionRole, large: wx.getStorageSync('binhe.garden.formal.large') === true,
      mine: view === 'mine', registered: view === 'registered',
      showGroups: view === 'mine' || view === 'groups'
    })
  }
  page.url = normalized.pathname + normalized.search
  page.title = source.pages[route].config.navigationBarTitleText
  pageStack.push(page)
  document.getElementById('page-style').textContent = source.pages[route].css
  document.getElementById('native-title').textContent = source.pages[route].config.navigationBarTitleText
  const tab = source.tabs.some(item => item.pagePath === route)
  document.getElementById('native-tabs').hidden = !tab
  document.body.classList.toggle('native-has-tabs', tab)
  document.getElementById('native-back').style.visibility = tab ? 'hidden' : 'visible'
  syncTabState(route)
  selectMainCapsule(tab ? document.querySelector('#native-tabs [aria-current=true]') : null)
  const historyMethod = historyReady && !['replace', 'history'].includes(mode) ? 'pushState' : 'replaceState'
  const depth = (history.state?.binheDepth || 0) + (historyMethod === 'pushState' ? 1 : 0)
  page.historyDepth=depth
  history[historyMethod]({ binhePage: page.url, binheDepth: depth }, '', '#' + page.url)
  historyReady = true
  if(window.desktopPanel)parent.panelChanged(page.url)
  render()
  window.scrollTo(0, restored && !globals.globalData.neighborEntry ? page.scrollTop || 0 : 0)
  if (!swapping && !fly) animateNavigation(tab ? 'tab' : 'forward')
  fly?.()
  const current = page
  try {
    if (!restored) await current.onLoad?.(Object.fromEntries(normalized.searchParams))
    if (current === page) await current.onShow?.()
  }
  catch (error) { toast(error.message) }
}

function back({ delta = 1, fail, fromHistory = false, swapping = false } = {}) {
  if (!swapping && !fromHistory && guardDraft(()=>back({delta,fail})))return
  if (window.desktopPanel && pageStack.length < 2 && !history.state?.binheDepth) return parent.closeCommunity()
  if (pageStack.length < 2) {
    if (history.state?.binheDepth > 0) { history.go(-Math.min(delta, history.state.binheDepth)); return }
    if (fail) return fail()
    return visit('/pages/home/index', 'tab')
  }
  if (!swapping && !reducedMotion.matches && document.startViewTransition) {
    return turnPage('back', null, () => back({ delta, fail, fromHistory, swapping:true }))
  }
  const count = Math.min(delta, pageStack.length - 1)
  for (let index = 0; index < count; index++) pageStack.pop()?.onUnload?.()
  page = pageStack.pop()
  if(window.desktopPanel)parent.panelChanged(page.url)
  const previous = page
  // Retain the previous instance so form selections and tab state survive returning.
  pageStack.push(previous)
  document.getElementById('page-style').textContent = source.pages[page.route].css
  document.getElementById('native-title').textContent = page.title || source.pages[page.route].config.navigationBarTitleText
  const tab = source.tabs.some(item => item.pagePath === page.route)
  document.getElementById('native-tabs').hidden = !tab
  document.body.classList.toggle('native-has-tabs', tab)
  document.getElementById('native-back').style.visibility = tab ? 'hidden' : 'visible'
  selectMainCapsule(tab ? document.querySelector('#native-tabs [aria-current=true]') : null)
  if(!window.desktopPanel) syncTabState(page.route)
  if (!fromHistory) { restoringHistory = true; history.go(-count) }
  composingField = null
  render()
  window.scrollTo(0, page.scrollTop || 0)
  if (!swapping) animateNavigation('back')
  Promise.resolve(page.onShow?.()).catch(error => toast(error.message))
}

addEventListener('popstate', () => {
  if (restoringHistory) { restoringHistory = false; return }
  if(hasDraft() && history.state?.binheDepth < page.historyDepth){
    const delta=page.historyDepth-history.state.binheDepth
    restoringHistory=true
    history.go(delta)
    guardDraft(()=>history.go(-delta))
    return
  }
  const target = location.hash.slice(1) || '/pages/home/index'
  const index = pageStack.findLastIndex(item => item.url === target)
  if (index >= 0 && index < pageStack.length - 1) back({ delta: pageStack.length - index - 1, fromHistory: true })
  else if (page?.url !== target) visit(target, 'history').catch(error => toast(error.message))
})

async function chooseFiles(options, accept, image) {
  const input = document.createElement('input')
  input.type = 'file'; input.accept = accept; input.multiple = options.count > 1
  input.oncancel = () => options.fail?.({ errMsg: 'cancel' })
  input.onchange = async () => {
    try {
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
        bitmap.close()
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
    } catch (error) { options.fail?.({ errMsg: error.message || '无法读取所选文件' }) }
  }
  input.click()
}

const wx = {
  cloud: {
    init() {},
    async callFunction({ data }) {
      const owner = page
      const response = await fetch('/api/community', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      if (response.status === 401) { window.shellLocation.href = '/login'; throw new Error('请先登录') }
      const result = await response.json()
      if (owner === page && result?.ok && ['create','result','join','profile','activityCreate','noticePublish','aidCreate','postPublish','inviteIssue'].includes(data.action)) {
        owner.draftSaved=true
        await buttonMotion.success(pageRoot.querySelector('.submit-motion[aria-busy=true]'))
      }
      return { result }
    },
  },
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync(key) { try { return JSON.parse(localStorage.getItem(key)) } catch { return undefined } },
  setStorageSync(key, value) { localStorage.setItem(key, JSON.stringify(value)) },
  navigateTo({ url, fail }) { visit(url).catch(fail) },
  redirectTo({ url }) { visit(url, 'replace') },
  switchTab({ url }) { visit(url, 'tab') },
  navigateBack(options) { back(options) },
  setNavigationBarTitle({ title }) { if (page) page.title = title; document.getElementById('native-title').textContent = title },
  showToast({ title, field }) {
    if(!window.desktopPanel && page?.data.photos?.length && /图片|照片/.test(title) && /失败|重试|过大|超出/.test(title)){
      page.uploadFailure=title
      queueRender()
    }
    if(title==='已确认完成' && page?.route==='pages/repair-detail/index' && page.data.order?.state==='closed'){
      page.thanked=true
      queueRender()
    }else if (!window.desktopPanel && ['pages/form/index','pages/post/index'].includes(page?.route) && phoneFormError(page,title,field)) {
      queueRender()
    }else toast(title)
  },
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
    const file = localFiles.get(src)
    const url = file ? URL.createObjectURL(new Blob([file.bytes], { type: file.mime })) : src
    const cleanup = () => { if (file) URL.revokeObjectURL(url) }
    const image = new Image()
    image.onload = () => { cleanup(); success({ width: image.width, height: image.height }) }
    image.onerror = () => { cleanup(); fail?.({ errMsg: '照片无法读取' }) }
    image.src = url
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
    modal.close(); modal.oncancel = null; modal.replaceChildren(); modal.setAttribute('aria-label', '查看照片')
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
  async openDocument({ filePath, fileType, success, fail }) {
    try {
      modal.close(); modal.oncancel = null; modal.replaceChildren(); modal.setAttribute('aria-label', '查看文档附件')
      const heading = document.createElement('h2'); heading.textContent = '文档附件'
      modal.append(heading)
      if (fileType === 'docx' || fileType === 'pdf') {
        const response = await fetch(filePath + (filePath.includes('?') ? '&' : '?') + 'view=text')
        if (!response.ok) throw new Error('文档无法打开，请重试')
        const { text } = await response.json()
        const content = document.createElement('p'); content.className = 'native-document-text'
        content.textContent = text || '此文档暂无可预览的文字，请下载原文查看。'
        modal.append(content)
      }
      const link = document.createElement('a'); link.href = filePath; link.target = '_blank'; link.rel = 'noopener'
      link.textContent = '打开或下载原文'; link.className = 'native-document-link'
      modal.append(link, makeButton('关闭', () => modal.close())); modal.showModal(); success?.({})
    } catch (error) { fail?.({ errMsg: error.message }) }
  },
  makePhoneCall({ phoneNumber }) { location.href = 'tel:' + phoneNumber },
  setClipboardData({ data, success, fail }) { navigator.clipboard.writeText(data).then(() => { toast('已复制'); success?.() }).catch(fail) },
  getNetworkType({ success }) { success({ networkType: navigator.onLine ? 'wifi' : 'none' }) },
  onNetworkStatusChange(handler) {
    handler.webListener = () => handler({ isConnected: navigator.onLine })
    addEventListener('online', handler.webListener); addEventListener('offline', handler.webListener)
  },
  offNetworkStatusChange(handler) { removeEventListener('online', handler.webListener); removeEventListener('offline', handler.webListener) },
  openPrivacyContract() {
    dialog({ title: '用户隐私保护指引', content: [
      '本指引说明钱塘滨和花园 Web 版当前功能使用的数据。',
      '账号与房屋\n登录账号、密码校验信息、姓名或昵称、角色和房屋绑定关系用于识别身份、展示本人记录和控制操作权限。居民通过物业邀请码绑定房屋，员工由管理员开通。',
      '报修服务\n报修位置、问题描述、主动选择上传的照片和处理记录用于受理、派单、维修及确认。相关内容按居民、物业和维修人员的业务权限访问。',
      '邻里与活动\n你发布的动态、求助、评论、昵称及所附图片会按相应发布状态展示给小区用户。报名、小组参与和互助状态用于显示名额与本人记录，举报原因交由物业处理。',
      '联系电话\n资料中的联系电话选填。求助中的号码仅在你同意联系授权后，向符合该求助联系条件的当前接单人提供。取消授权或接单状态变化后，访问条件会重新检查。',
      '图片和文档\n仅上传你主动选择的文件。通知附件按业务权限读取，访问链接有有效期。浏览器可能使用系统预览或下载能力打开原文件。',
      '本机保存\n浏览器保存登录会话和大字号偏好。退出登录会结束当前会话；大字号设置保留在这台设备的浏览器中。',
      '查看与更正\n你可以在「我的」查看个人记录、编辑昵称和联系电话。房屋、角色、账号停用及其他资料处理事项，请联系小区物业或管理员。',
      '数据环境\nWeb 版使用独立服务环境，本次移植没有读取或迁移原微信小程序中的住户资料和业务记录。',
    ].join('\n\n'), showCancel: false, confirmText: '知道了' })
  },
}

for (const tab of source.tabs) {
  const control = makeButton('', () => {
    if(!window.desktopPanel && sessionRole==='worker' && tab.pagePath==='pages/neighbors/index') return visit('/pages/repairs/index')
    return visit('/' + tab.pagePath, 'tab')
  })
  control.dataset.path = tab.pagePath
  const image = document.createElement('img'); image.src = '/' + tab.iconPath; image.alt = ''
  const label = document.createElement('span'); label.textContent = tab.text
  control.append(image, label)
  document.getElementById('native-tabs').append(control)
}
document.getElementById('native-back').onclick = () => back()
document.getElementById('native-refresh').onclick = () => {
  modal.close()
  modal.oncancel = null
  modal.setAttribute('aria-label', '更多操作')
  modal.replaceChildren(
    makeButton('刷新当前页面', () => {
      modal.close()
      const refresh = page?.onPullDownRefresh || page?.refresh || page?.onShow
      Promise.resolve(refresh?.call(page)).catch(error => toast(error.message))
    }),
    makeButton('退出登录', async function logout() {
      if(guardDraft(logout))return
      const result = await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      if (result.ok) window.shellLocation.href = '/login'
      else toast('退出失败，请稍后重试')
    }),
    makeButton('关闭', () => modal.close()),
  )
  modal.showModal()
}
addEventListener('touchstart', event => {
  const enabled = page && !modal.open && !pageRoot.querySelector('.mask') && source.pages[page.route].config.enablePullDownRefresh
  pullStart = enabled && scrollY <= 0 && event.touches.length === 1 ? event.touches[0].clientY : null
}, { passive: true })
let embeddingViewport = null
function updateKeyboard() {
  const viewport = window.visualViewport
  const top = Math.max(viewport?.offsetTop || 0, embeddingViewport?.top || 0)
  const bottom = Math.min((viewport?.offsetTop || 0) + (viewport?.height || innerHeight), embeddingViewport?.bottom ?? innerHeight)
  const inset = Math.max(0, innerHeight - bottom)
  document.documentElement.style.setProperty('--native-visible-height', Math.max(1, bottom - top) + 'px')
  document.documentElement.style.setProperty('--native-visible-top', top + 'px')
  document.documentElement.style.setProperty('--native-bottom-inset', inset + 'px')
  const input = document.activeElement
  if (!input?.dataset.keyboardHandler || !window.visualViewport) return
  const gap = innerHeight - visualViewport.height - visualViewport.offsetTop
  const height = gap > 120 ? Math.round(gap) : 0
  if (page?.data.keyboard !== height) callHandler(input.dataset.keyboardHandler, input, { height })
}
window.visualViewport?.addEventListener('resize', updateKeyboard)
window.visualViewport?.addEventListener('scroll', updateKeyboard)
addEventListener('resize', updateKeyboard)
// The hosting iframe can be taller than the phone's visible browser area.
// Implicit-root observers include ancestor frame clipping across origins;
// the iframe's own visualViewport cannot report that clipping.
if (window.parent !== window && 'IntersectionObserver' in window) {
  const probe = document.createElement('div')
  probe.className = 'native-viewport-probe'
  probe.setAttribute('aria-hidden', 'true')
  probe.inert = true
  document.body.append(probe)
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting || !entry.intersectionRect.height) return
    embeddingViewport = { top: entry.intersectionRect.top, bottom: entry.intersectionRect.bottom }
    updateKeyboard()
  }, { threshold: Array.from({ length: 1001 }, (_, i) => i / 1000) })
  observer.observe(probe)
}
updateKeyboard()
addEventListener('touchend', event => {
  if (pullStart !== null && event.changedTouches[0]?.clientY - pullStart > 85) {
    Promise.resolve(page?.onPullDownRefresh?.()).catch(error => toast(error.message))
  }
  pullStart = null
}, { passive: true })
swiperTimer = setInterval(() => {
  if(document.hidden || reducedMotion.matches) return
  const swiper = pageRoot.querySelector('.native-swiper')
  if (!swiper || page?.data.autoplayMessages === false || swiper.children.length < 2) return
  const vertical = swiper.classList.contains('vertical')
  const size = vertical ? swiper.clientHeight : swiper.clientWidth
  const offset = vertical ? swiper.scrollTop : swiper.scrollLeft
  const next = (Math.round(offset / size) + 1) % swiper.children.length
  swiper.scrollTo({ [vertical ? 'top' : 'left']: next * size, behavior: 'smooth' })
}, 6000)
async function startCommunity() {
  let account
  if(window.desktopPanel) account=parent.panelAccount()
  else {
    const response=await fetch('/api/session')
    if (!response.ok) { window.shellLocation.href = '/login'; return }
    account=await response.json()
  }
  classroomSession = account.classroom === true
  const switched = classroomSession && new URLSearchParams(location.search).get('experience')===account.role
  if(switched){
    history.replaceState(history.state,'','/'+location.hash)
    const badge=note('已切换为'+roleNames[account.role],'role-arrival class-switch')
    badge.dataset.role=account.role;badge.setAttribute('role','status');document.body.append(badge)
    setTimeout(()=>badge.remove(),1500)
  }
  sessionRole = account.role
  if(!window.desktopPanel) mobileScreens.start(account,source)
  if(window.desktopPanel){
    window.suspendPanel=()=>{
      modal.close()
      page?.onHide?.()
      for(const item of pageStack)item.onUnload?.()
      for (const item of mainPages.values()) if(!pageStack.includes(item))item.onUnload?.()
      pageStack.length=0
      mainPages.clear()
      page=null
      pageRoot.replaceChildren()
    }
    window.switchPanel=path=>{
      window.suspendPanel()
      history.replaceState({binheDepth:0},'','/panel')
      return visit(path,'history').catch(error=>toast(error.message))
    }
    const path=window.frameElement.dataset.page
    if(path)await window.switchPanel(path)
    return
  }
  if (account.role === 'admin') { window.shellLocation.href = '/login'; return }
  const route = location.hash.slice(1)
  await visit(route.startsWith('/pages/') ? route : '/pages/home/index', 'tab')
}
if (!window.desktopDevice || window.desktopPanel) startCommunity().catch(error => toast(error.message))

let foldFrame, lastFold
function syncHeaderFold(){
  foldFrame=0
  const distance=Math.max(0,scrollY)
  const fold=reducedMotion.matches?Number(distance>=52):Math.min(1,distance/76)
  if(lastFold===fold)return
  lastFold=fold
  document.body.style.setProperty('--header-fold',String(fold))
}
window.addEventListener('scroll',()=>{if(!foldFrame&&!document.hidden)foldFrame=requestAnimationFrame(syncHeaderFold)},{passive:true})
reducedMotion.addEventListener('change',syncHeaderFold)
syncHeaderFold()

function note(text, style='context-note'){
  const el=document.createElement('div')
  el.className=style
  el.textContent=text
  return el
}
function refinePage(owner){
  const d=owner.data, find=s=>pageRoot.querySelector(s), all=s=>Array.from(pageRoot.querySelectorAll(s))
  const role=sessionRole
  pageRoot.dataset.role=role
  const avatar=find('.me .profile-head img.avatar')
  if(avatar && (role==='office'||role==='worker')){
    const portrait=document.createElement('span')
    portrait.className=avatar.className
    portrait.setAttribute('aria-hidden','true')
    avatar.replaceWith(portrait)
  }
  if(find('.home-welcome')){
    const hour=new Date().getHours()
    setLight(hour)
    find('.welcome-place').textContent=(hour<6?'夜深了':hour<11?'早上好':hour<14?'中午好':hour<18?'下午好':'晚上好')+' · '+roleNames[role]
    const order=find('.current-order'), notice=find('.notice-hero')
    if(order && notice && order.previousElementSibling?.classList.contains('home-section')) notice.before(order.previousElementSibling,order)
    if(role==='office'||role==='worker'){
      const box=makeButton('',()=>find('.service.repairs')?.click())
      box.className='work-count'
      find('.home-welcome').after(box)
      const paint=orders=>{
        const states=role==='office'?{waiting:'待派单',assigned:'待接手',working:'维修中',repaired:'待确认'}:{assigned:'待开始',working:'维修中',repaired:'待确认'}
        box.replaceChildren(...Object.entries(states).map(([key,name])=>note(orders.filter(o=>o.state===key).length+'\n'+name,'count')))
      }
      if(owner.totals) paint(owner.totals)
      if(!owner.countRequest && (!owner.countTime || Date.now()-owner.countTime>9000)){
        owner.countRequest=wx.cloud.callFunction({data:{action:'repairs',data:{}}}).then(({result})=>{
          if(result.ok && page===owner){
            owner.countTime=Date.now()
            if(owner.totals && orderKey(owner.totals)!==orderKey(result.value.orders))highlightUpdate('.work-count')
            owner.totals=result.value.orders
            if(!window.desktopPanel)mobileScreens.work(owner,role)
            const live=find('.work-count')
            if(live){paint(owner.totals);live.replaceChildren(...box.children)}
          }
        }).catch(()=>{}).finally(()=>{owner.countRequest=null})
      }
    }
  }
  for(const post of all('.post')){
    const report=post.querySelector('.report-action')
    if(report){
      const menu=document.createElement('details'), more=document.createElement('summary')
      more.textContent='•••';more.setAttribute('aria-label','更多动态操作')
      menu.append(more,report);post.prepend(menu)
    }
  }
  const tasks=(d.aidSections||[]).flatMap(s=>s.tasks)
  all('.aid-row').forEach((row,i)=>{
    const t=tasks[i];if(!t)return
    row.dataset.state=t.state
    const meta=row.querySelector('.aid-meta')
    meta?.prepend(note((t.author||'邻')[0],'aid-initial'))
    if(!t.own && t.state==='open' && role==='resident' && t.status==='published')meta?.append(note('我可以帮忙 ›','aid-cta'))
  })
  if(d.tab==='clubs'&&!d.loading&&!d.error)find('.neighbor-banner')?.after(note('加入小组认识邻居，参加活动需单独报名。'))
  all('.activity-row').forEach((row,i)=>{
    const a=d.items?.[i];if(!a?.capacity)return
    const count=a.capacity-a.remaining
    const meter=document.createElement('progress');meter.max=a.capacity;meter.value=count
    meter.setAttribute('aria-label','已报名比例')
    const line=note(count+' / '+a.capacity+' 人报名','attendance');line.append(meter)
    row.append(line)
  })
  if(window.desktopPanel&&d.kind==='repair'&&find('.repair-picker')){
    const f=d.fields||{}
    find('.ui-form').prepend(note(!f.place?'1 / 3　先选择设施所在区域':!f.customPlace?.trim() || !f.issue || (f.issue==='其他问题' && !f.customIssue?.trim())?'2 / 3　填写具体位置，选择故障类型':'3 / 3　核对信息后提交，可附现场照片'))
  }
  if(owner.route==='pages/repair-detail/index'&&d.order){
    const steps={waiting:'物业派单',assigned:'维修人员接手',working:'维修人员提交结果',repaired:'住户确认',confirmed:'已完成',closed:'已结束'}
    const i=Object.keys(steps).indexOf(d.order.state)
    if(i>=0){
      const bar=note(i<4?'下一步 · '+steps[d.order.state]:steps[d.order.state])
      const meter=document.createElement('progress');meter.max=5;meter.value=Math.min(i+1,5);meter.setAttribute('aria-label','报修进度');bar.append(meter)
      const status=!window.desktopPanel && find('.resident-status,.detail-summary,.office-detail-heading')
      if(status){bar.classList.add('inline-progress');status.append(bar)}
      else find('.page')?.prepend(bar)
    }
  }
  if(!d.loading&&!d.error)for(const empty of all('.empty,.clubs-status')){
    if(!/暂无|还没有|暂时没有|没有找到/.test(empty.textContent))continue
    empty.classList.add('bird-empty')
    if(find('.neighbors .floating'))empty.setAttribute('aria-description','点击下方按钮发布求助')
  }
}

function setLight(hour){
  pageRoot.dataset.light=hour<6||hour>=19?'night':hour<10?'dawn':hour<16?'day':'dusk'
}
function highlightUpdate(selector){
  const target=pageRoot.querySelector(selector)
  if(!target)return
  target.dataset.updated='true'
  if(!reducedMotion.matches)target.animate([{boxShadow:'0 0 0 3px #168bff8c'},{boxShadow:'0 0 0 0 #168bff00'}],{duration:850,easing:'ease-out'})
}
function orderKey(orders=[]){
  return orders.map(o=>[o.id,o.state,o.steps?.length].join(':')).join('|')
}
function showLiveFeedback(owner){
  const d=owner.data
  if(owner.thanked && d.order?.state==='closed'){
    const thanks=note('谢谢你，和邻居一起守护家园','repair-thanks')
    thanks.setAttribute('role','status')
    thanks.append(makeButton('返回首页',()=>visit('/pages/home/index','tab')))
    pageRoot.querySelector('.page')?.prepend(thanks)
    if(!owner.celebrated){
      owner.celebrated=true
      if(!reducedMotion.matches)thanks.animate([{opacity:0,translate:'0 10px'},{opacity:1,translate:'0 0'}],{duration:270})
      window.scrollTo(0,0)
    }
  }
  if(d.loading||d.error||!d.role)return
  const key=d.order?orderKey([d.order]):owner.orders?orderKey(owner.orders):d.messages?JSON.stringify([d.current?.state,d.current?.id,d.messages.map(m=>m.key)]):null
  if(key!==null && owner.liveKey!==undefined && owner.liveKey!==key){
    if(owner.orders){
      const previous=new Set(owner.liveKey.split('|'))
      for(const order of owner.orders){
        if(!previous.has(orderKey([order])))highlightUpdate('button[data-id="'+CSS.escape(String(order.id))+'"]')
      }
    }
    for(const selector of ['.context-note','.resident-step-latest','.timeline-row.last','.home-messages','.current-order','.repair-filters','.office-repair-tabs'])highlightUpdate(selector)
  }
  owner.liveKey=key
}
function canSync(owner){
  return owner && page===owner && !document.hidden && navigator.onLine && !owner.data.loading &&
    !owner.data.saving && !owner.data.pending && !owner.data.retryAction && !owner.data.error &&
    !owner.openingMessage && !owner.messageSwipeActive &&
    !document.querySelector('dialog[open],.bottom-sheet,.mask,input:focus,textarea:focus,select:focus')
}
async function syncOrders(){
  const owner=page
  if(!canSync(owner)||owner.syncing||Date.now()-(owner.lastSync||0)<5000)return
  const section=owner.route.split('/')[1]
  if(!['home','repairs','repair-detail'].includes(section))return
  owner.syncing=true
  owner.lastSync=Date.now()
  try{
    if(section==='home'){
      setLight(new Date().getHours())
      return await owner.refresh(true)
    }
    const single=section==='repair-detail'
    if(single && (!owner.data.order || owner.data.order.state==='closed'))return
    const old=single?[owner.data.order]:owner.orders
    if(!old)return
    const {result}=await wx.cloud.callFunction({data:{action:single?'repair':'repairs',data:single?{id:owner.id}:{}}})
    if(!result.ok||!canSync(owner))return
    const incoming=single?[result.value.order]:result.value.orders
    if(orderKey(old)!==orderKey(incoming))await owner.refresh()
  }catch{
    // Leave the last successful view intact during a transient failure.
  }finally{owner.syncing=false}
}
setInterval(syncOrders,12000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncOrders()})

function refinePhone(owner) {
  const d=owner.data, find=s=>pageRoot.querySelector(s)
  function label(text,cls){
    const el=document.createElement('div')
    el.textContent=text
    el.className=cls
    return el
  }
  if(d.retrySubmission)find('.card')?.classList.add('submission-unknown')
  if(d.tab==='aid'){
    pageRoot.querySelectorAll('.aid-group-title').forEach(el=>el.remove())
    const tasks=(d.aidSections||[]).flatMap(section=>section.tasks)
    pageRoot.querySelectorAll('.aid-row').forEach((row,i)=>{
      const task=tasks[i], meta=row.querySelector('.aid-meta'), heading=row.querySelector('.aid-heading')
      if(!task||!meta||!heading)return
      const action=task.own && task.state==='review'?'查看并确认':
        !task.own && task.state==='open' && sessionRole==='resident' && task.status==='published'?'我来帮忙':'查看详情'
      const author=label(task.author||'邻居','aid-person')
      author.append(label(task.time||'','small muted'))
      const avatar=document.createElement('img')
      avatar.alt='';avatar.src='/assets/binbin-avatar.jpg'
      meta.replaceChildren(avatar,author)
      const badge=heading.querySelector('.badge')
      if(badge){
        if(task.state==='open'&&task.status==='published')badge.textContent='等待帮助'
        meta.append(badge)
      }
      row.prepend(meta)
      const footer=label('','aid-bottom')
      footer.append(label(task.participation||'','small muted'),label(action,action==='我来帮忙'?'aid-cta aid-offer':'aid-cta'))
      row.append(footer)
    })
    const publish=find('.aid-list .floating') || find('.neighbors .floating.btn')
    if(publish)publish.textContent='＋ 发布求助'
  }
  const note=find('textarea[data-key=customIssue]')
  if(note){
    const counter=find('.repair-count')
    note.closest('.field').querySelector('.field-label').prepend(counter)
    note.maxLength=d.noteLimit
    if(note.value.length>d.noteLimit) {
      note.setAttribute('aria-invalid','true')
      find('.repair-count').style.color='#bf3030'
    }
    pageRoot.querySelectorAll('.repair-picker').forEach((picker,i)=>{
      picker.closest('.field')?.before(label(i?'故障信息':'故障位置','phone-section'))
    })
  }
  if(owner.route.startsWith('pages/aid/')){
    pageRoot.querySelectorAll('.badge.open').forEach(badge=>{badge.textContent='等待帮助'})
  }
  const card=find('.resident-aid')
  if(card){
    const task=d.task
    const heading=find('.resident-aid-heading')
    const author=heading.querySelector('.muted')
    if(author){
      const icon=document.createElement('img')
      icon.src='/assets/binbin-avatar.jpg'
      icon.alt=''
      icon.className='aid-author-icon'
      author.prepend(icon)
    }
    find('.resident-aid-copy').prepend(label('求助说明','phone-section'))
    const hint=find('.resident-aid-hint')
    if(task.status==='published'){
      const progress=label('','phone-progress')
      const step=['open','helping','review','done'].indexOf(task.state)
      if(step>=0){
        ;['已发布','已接单','待确认','已完成'].forEach((text,i)=>{
          progress.append(label(text,i<=step?'reached':''))
        })
        find('.resident-aid-copy').after(progress)
      }
      if(hint && task.own && task.state==='open')hint.textContent='邻居接单后，你可以在这里查看接单人。'
    }
  }
  if(d.loading||d.error)return
  if(d.showGroups && !d.mine && d.role==='resident'){
    find('.activity-create')?.remove()
    find('.activity-filters')?.remove()
    find('.activity-intro')?.remove()
    find('.activity-page .h2.space-bottom')?.remove()
    pageRoot.querySelectorAll('.activity-row,.activity-page>.empty').forEach(el=>el.remove())
    const joined=d.groups.filter(g=>g.joined).map(g=>g.id)
    for(const button of pageRoot.querySelectorAll('.group-row .joined')){
      if(owner.lastJoined && !owner.lastJoined.includes(button.dataset.id) && !reducedMotion.matches)
        button.animate([{transform:'scale(.9)'},{transform:'scale(1.06)'},{transform:'none'}],{duration:340})
    }
    const rows=Array.from(pageRoot.querySelectorAll('.group-row'))
    const first=rows[0]
    if(first){
      const list=document.createDocumentFragment()
      const anchor=document.createComment('groups')
      first.before(anchor)
      for(const member of [true,false]){
        const items=rows.filter(row=>Boolean(row.querySelector('.joined'))===member)
        if(items.length)list.append(label(member?'我的小组':'发现小组','phone-section'),...items)
      }
      anchor.replaceWith(list)
    }
    owner.lastJoined=joined
    return
  }
  const feed=find('.feed-empty')
  const aid=find('.aid-filters') && find('.neighbors .bird-empty')
  const activity=find('.activity-create')
  const empty=feed||aid||(activity&&find('.activity-page .bird-empty'))
  if(empty && d.role==='resident'){
    let action=feed?find('.feed-publish'):aid?find('.neighbors .floating'):activity
    if(!action)return
    if(aid && d.mine){
      action.remove()
      action=makeButton('查看全部求助',()=>find('.aid-filter[data-mine=no]').click())
    }
    empty.classList.add('bird-empty','phone-empty')
    empty.removeAttribute('aria-description')
    action.className='btn btn-main phone-action'
    if(activity)action.textContent='＋ 发起活动'
    const name=d.filters?.find(item=>item.id===d.current)?.name
    const title=feed?'还没有邻里动态':aid?(d.mine?'你还没有参与互助':'暂时没有求助'):(d.current==='all'?'近期还没有活动': '近期还没有'+name+'活动')
    const hint=feed?'分享小区照片，聊聊邻里新鲜事。':aid?(d.mine?'看看邻居们需要哪些帮助。':'有需要时，可以请邻居搭把手。'):'约上邻居，一起参加吧。'
    empty.replaceChildren(label(title,'h2'),label(hint,'small muted'),action)
  }else if(activity){
    activity.classList.add('phone-float')
    find('.activity-page').style.paddingBottom='110px'
  }
}

function phoneFormError(owner,text,field){
  const key=field || (owner.route==='pages/post/index' && text==='请先填写正文' ? 'post' :
    /邀请码.*无效|请填写邀请码|请输入.*邀请码/.test(text) ? 'code' : null)
  if(!key)return false
  const selector=key==='post'?'.publish-text':key==='group'?'.event-groups':key==='place'?'select':key==='issue'?'select[aria-label*="故障类型"]':('[data-key="'+key+'"]')
  if(!pageRoot.querySelector(selector))return false
  const labels={startDate:'请选择检修开始日期',startTime:'请选择开始时间',endDate:'请选择结束日期',impact:'请填写影响范围',expiryDate:'请选择下架日期',expiryTime:'请选择下架时间',
    ...(owner.data.kind==='notice' && !owner.data.fields.endTime?{endTime:'请选择结束时间'}:{}),
    ...(owner.data.kind==='task'?{body:'请填写求助说明'}:owner.data.kind==='notice'?{body:'请填写通知正文'}:owner.data.kind==='event'?{customPlace:'请填写具体活动地点'}:{}),
    place:owner.data.kind==='event'?'请选择活动地点':'请选择所属区域',issue:'请选择故障类型',title:owner.data.kind==='event'?'请填写活动名称':owner.data.kind==='task'?'请填写求助标题':'请填写通知标题',date:'请选择活动日期',clock:'请选择活动时间'}
  owner.formError={selector,text:labels[key]||text,fresh:true}
  return true
}
function displayPhoneError(owner){
  const problem=owner.formError
  const el=pageRoot.querySelector(problem.selector)
  if(!el){owner.formError=null;return}
  if(el.dataset.key==='phoneConsent') el.closest('.between')?.classList.add('consent-row')
  fieldAlert(pageRoot,[el],problem.text,problem.fresh)
  problem.fresh=false
  const clear=()=>{owner.formError=null;clearFieldAlert(pageRoot)}
  el.addEventListener('input',clear,{once:true})
  el.addEventListener('change',clear,{once:true})
  if(el.matches('.event-groups'))el.addEventListener('click',clear,{once:true})
  pageRoot.querySelector('.fixed button,.inline-submit button,.publish-submit')?.addEventListener('click',clear,{capture:true,once:true})
  if(el.dataset.key==='phoneConsent')pageRoot.querySelector('[data-key=phone]')?.addEventListener('input',clear,{once:true})
}

function draftValue(owner){
  const d=owner.data
  if(!['pages/form/index','pages/post/index'].includes(owner.route))return
  return JSON.stringify([d.fields,d.body,d.group?.id,d.document?.id,d.photos])
}
function hasDraft(){
  return !window.desktopPanel && page?.initialDraft!==undefined && !page.draftSaved && draftValue(page)!==page.initialDraft
}
function guardDraft(proceed){
  if(!hasDraft())return false
  const owner=page
  if(owner.data.submitting){toast('正在提交，请稍候');return true}
  dialog({title:'放弃未提交的内容？',content:'离开后，本次填写的内容将不会保存。',confirmText:'放弃并离开',cancelText:'继续填写',
    success({confirm}){if(confirm && page===owner){owner.draftSaved=true;proceed()}}})
  return true
}
addEventListener('beforeunload',event=>{
  if(hasDraft()){event.preventDefault();event.returnValue=''}
})

function phoneLayout(owner){
  const d=owner.data, route=owner.route, role=sessionRole
  const find=s=>pageRoot.querySelector(s)
  const all=s=>pageRoot.querySelectorAll(s)
  const set=(selector,text)=>{const el=find(selector);if(el)el.textContent=text}
  const service=(key,title,url,icon)=>{
    const btn=find('.service.'+key)
    if(!btn)return
    btn.querySelector('.service-label').textContent=title
    if(icon){
      const shape=icon==='clock'?'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>':'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="m8 12 3 3 5-6"/>'
      const url='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke="#006bd1" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+shape+'</svg>')
      btn.querySelector('img').src=url
      btn.style.setProperty('--glyph','url("'+url+'")')
    }
    if(url)btn.addEventListener('click',e=>{e.stopImmediatePropagation();visit('/pages/'+url)},true)
  }
  if(route==='pages/home/index'){
    service('map','设施查询')
    if(role==='worker'){
      service('repairs','待开始任务')
      service('aid','维修中任务','repairs/index?filter=working','clock')
    }else if(role==='office'){
      service('aid','内容审核','moderation/index','review')
      service('notices','发布通知','form/index?kind=notice')
    }
  }
  if(route==='pages/map/index'){
    document.getElementById('native-title').textContent=owner.title='设施查询'
    find('.map-unavailable')?.remove()
    set('.map-example','示例位置 · 点击设施查看位置说明')
  }
  if(route==='pages/moderation/index'){
    set('[data-tab=published]','已发布')
    set('[data-tab=reports]','待处理')
  }
  if(route==='pages/neighbors/index'){
    const fab=find('.fab')
    if(fab){fab.className='floating btn btn-main btn-pill';fab.textContent='＋ 发布动态'}
    const send=find('.comment-send')
    if(send)send.disabled=d.pending||!d.comment.trim()
    if(role==='worker' && find('.empty') && !d.loading && !d.error){
      set('.empty','维修身份可查看社区活动')
      const browse=makeButton('查看活动',()=>visit('/pages/activities/index'))
      browse.className='btn btn-main space-top'
      find('.empty').append(browse)
    }
  }
  if(d.photos?.length && (route==='pages/form/index'||route==='pages/post/index')){
    const grid=find('.photo-grid')
    if(grid && (d.submitting || owner.uploadFailure)){
      const status=document.createElement('div')
      status.className='upload-status'+(d.submitting?'':' failed')
      status.setAttribute('role','status')
      status.textContent=d.submitting?'正在提交，已选 '+d.photos.length+' 张照片':owner.uploadFailure
      grid.after(status)
    }
  }
  if(route==='pages/form/index'){
    for(const el of all('.field-label')){
      if(!el.querySelector('.required') && /^(维修说明|未修好原因|通知标题|通知正文|检修开始|检修结束|影响范围|求助标题|求助说明)$/.test(el.textContent.trim())){
        const mark=document.createElement('span')
        mark.className='required'
        mark.textContent=' *'
        el.append(mark)
      }
    }
    if(d.fields?.autoExpiry && find('[data-key=expiryDate]')) {
      const label=document.createElement('div')
      label.className='field-label'
      label.textContent='下架日期和时间 *'
      find('[data-key=expiryDate]').closest('.date-pickers')?.before(label)
    }
    if(d.kind==='repair' && find('.repair-count')){
      const count=find('.repair-count')
      if(d.fields.customIssue.length>d.noteLimit)count.textContent='超出 '+(d.fields.customIssue.length-d.noteLimit)+' 字'
      if(!d.fields.issue) find('[data-key=customIssue]').placeholder='请先选择故障类型，类型和说明共限 160 字'
    }
  }
  if(d.loading||d.error)return
  const empty=find('.bird-empty:not(.phone-empty),.feed-empty:not(.phone-empty)')
  if(!empty)return
  let title=empty.textContent.trim(), hint='', action=empty.querySelector('button')
  if(route==='pages/repairs/index'){
    if(role==='resident'){
      title='暂无报修记录';hint='公共设施有问题，可以在这里提交报修。'
      action=find('.fixed button')
      action?.parentElement.remove()
      if(action)action.textContent='提交报修'
    }else{
      title='暂无'+(d.filters.find(item=>item.key===d.filter)?.title||'')+'工单'
      hint=role==='worker'?'分配给你的任务会显示在对应分类中。':'切换分类可查看其他工单。'
    }
  }else if(route==='pages/activities/index' && d.mine){
    title='还没有加入小组';hint='找到兴趣相投的邻居。'
  }else if(route==='pages/activities/index' && d.registered){
    title='暂无即将参加的活动';hint='看看邻居们最近在组织什么。'
  }else if(route==='pages/aid/records/index'){
    title='暂无互助记录';hint='从一次举手之劳开始认识邻居。'
    action=makeButton('查看求助',()=>{globals.globalData.neighborEntry={tab:'aid'};visit('/pages/neighbors/index','tab')})
  }else if(route==='pages/moderation/index'){
    hint='新的内容会显示在对应分类中。'
  }else if(route==='pages/notices/index')hint='社区发布的通知会显示在这里。'
  else if(route==='pages/map/index')hint='试试搜索设施名称或附近位置。'
  else if(action)return
  const heading=document.createElement('div'), help=document.createElement('div')
  heading.className='h2';heading.textContent=title
  help.className='small muted';help.textContent=hint
  empty.classList.add('phone-empty','bird-empty')
  empty.replaceChildren(heading,help)
  if(action){action.className='btn btn-main phone-action';empty.append(action)}
}

function syncTabState(route){
  for (const element of document.querySelectorAll('#native-tabs button')) {
    if(!window.desktopPanel && element.dataset.path==='pages/neighbors/index'){
      element.querySelector('span').textContent=sessionRole==='worker'?'维修任务':sessionRole==='office'?'社区':'邻里'
      element.classList.toggle('task-tab',sessionRole==='worker')
    }
    const selected = element.dataset.path === route
    element.setAttribute('aria-current', String(selected))
    const configuration = source.tabs.find(tab => tab.pagePath === element.dataset.path)
    element.querySelector('img').src = '/' + (selected ? configuration.selectedIconPath : configuration.iconPath)
  }
}
