const byId = id => document.getElementById(id)
const workspace = byId('workspace')
const detail = byId('detail')
const statuses = { waiting: '待受理', assigned: '待开工', working: '维修中', repaired: '待确认', closed: '已完成' }
let profile
let selected
let generation = 0
let busy = false
let orders = []
let filter = 'all'
let lastListView
const officeFilters = [
  ['all', '全部', []],
  ['waiting', '待受理', ['waiting']],
  ['active', '处理中', ['assigned', 'working', 'repaired']],
  ['closed', '已完成', ['closed']],
]
const requestKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')

function node(tag, text, className) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  return element
}

function button(text, click, style) {
  const element = node('button', text, style)
  element.type = 'button'
  element.addEventListener('click', click)
  return element
}

let feedbackTimeout
function message(text = '', error = false) {
  clearTimeout(feedbackTimeout)
  if(text && !error && document.body.classList.contains('desk')) feedbackTimeout=setTimeout(()=>message(),3200)
  byId('feedback').textContent = text
  byId('feedback').classList.toggle('error', error)
}

async function api(endpoint, payload) {
  const response = await fetch('/api/' + endpoint, payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  } : undefined)
  const result = await response.json()
  if (!response.ok) {
    if (response.status === 401 && !['login', 'register'].includes(endpoint)) showLogin()
    throw new Error(result.error)
  }
  return result
}

function showLogin() {
  if (window.desktopDevice) byId('classroom').querySelector('small').lastChild.textContent = '注册后可在侧栏切换体验身份'
  if (document.body.classList.contains('desk')) return location.replace('/login')
  if (window.desktopDevice) history.replaceState(null,'','/login'+location.hash)
  generation++
  profile = undefined
  selected = undefined
  document.body.removeAttribute('data-role')
  byId('header-title').textContent = '钱塘滨和花园'
  byId('account').hidden = workspace.hidden = true
  byId('register').hidden = byId('administration').hidden = byId('resident-invitations').hidden = true
  chooseAuth(false)
}

function showList() {
  const drawer=detail.closest('dialog')
  if(drawer?.open){
    workspace.before(byId('feedback'))
    drawer.close()
  }
  workspace.classList.remove('show-detail')
  selected = undefined
  generation++
  detail.replaceChildren(node('p', '选择一张工单查看处理详情。', 'muted'))
  renderOrders()
}

function renderOrders() {
  if (document.body.classList.contains('desk')) return paintDesk()
  const office = profile?.role === 'office'
  const states = officeFilters.find(([key]) => key === filter)[2]
  const visible = office && filter !== 'all' ? orders.filter(order => states.includes(order.state)) : orders
  const signature = JSON.stringify([profile?.role, selected, filter,
    orders.map(({ id, place, body, state }) => [id, place, body, state])])
  if (lastListView === signature) return
  lastListView = signature
  if (office) byId('office-filters').replaceChildren(...officeFilters.map(([key, title, matching]) => {
    const count = key === 'all' ? orders.length : orders.filter(order => matching.includes(order.state)).length
    const item = button(`${title} ${count}`, () => {
      filter = key
      showList()
      byId('office-filters').querySelector('[aria-pressed="true"]')?.focus()
    }, 'filter-button')
    item.setAttribute('aria-pressed', String(key === filter))
    return item
  }))
  const list = byId('orders')
  list.replaceChildren(...visible.map(order => {
    const entry = node('li')
    const open = button('', () => openOrder(order.id).catch(error => message(error.message, true)))
    open.setAttribute('aria-current', String(selected === order.id))
    const copy = node('span', '', 'order-copy')
    copy.append(node('strong', order.body), node('span', `#${order.id}　${order.place}`, 'muted'))
    const status = !office && profile?.role === 'resident' && order.state === 'repaired' ? '待你确认' : statuses[order.state]
    open.append(copy, node('span', status, `status ${order.state}`), node('span', '›', 'order-arrow'))
    open.lastChild.setAttribute('aria-hidden', 'true')
    entry.append(open)
    return entry
  }))
  if (!visible.length) list.append(node('li', '暂无报修工单。', 'muted empty-list'))
}

let listRequest
async function refresh() {
  const current = profile
  const generationAtStart = generation
  if(!listRequest||listRequest.generation!==generation){
    const request={generation,promise:api('repairs')}
    listRequest=request
    const clear=()=>{if(listRequest===request)listRequest=null}
    request.promise.then(clear,clear)
  }
  const result = await listRequest.promise
  if (!current || profile !== current || generationAtStart !== generation) return
  const before = orders.find(o=>o.id===selected)
  orders = result.orders
  if (document.body.classList.contains('desk') && before && orders.some(o=>o.id===selected && o.state!==before.state) && !busy && !detail.querySelector('form')) {
    return openOrder(selected,false)
  }
  renderOrders()
}

function showProfile(account, snapshot) {
  if (account.role !== 'admin' && !window.desktopDevice) {
    location.href = account.classroom && account.role !== 'resident' ? '/#/pages/me/index' : '/'
    return
  }
  for (const id of ['auth-tabs','classroom','welcome-card']) byId(id).hidden = true
  profile = account
  orders = snapshot?.orders || []
  filter = 'all'
  lastListView = undefined
  document.body.dataset.role = account.role
  byId('community-entry').hidden = account.role === 'admin'
  byId('login').reset()
  byId('register').reset()
  byId('login').hidden = byId('register').hidden = true
  byId('account').hidden = false
  workspace.hidden = account.role === 'admin'
  byId('administration').hidden = account.role !== 'admin'
  byId('resident-invitations').hidden = account.classroom || account.role !== 'office'
  byId('resident-invitations').open = false
  byId('find-home').reset()
  byId('issue-resident').reset()
  byId('issue-resident').hidden = true
  byId('resident-code').textContent = ''
  byId('username').textContent = account.name
  byId('header-title').textContent = { admin: '滨和花园运营管理', office: '滨和花园物业' }[account.role] || '公共设施报修'
  if (account.role === 'admin') return showAdministration()
  byId('list-title').textContent = { resident: '我的报修', office: '物业报修工作台', worker: '我的维修任务' }[account.role]
  byId('new-repair').hidden = account.role !== 'resident'
  byId('repair-tip').hidden = account.role !== 'resident'
  byId('office-filters').hidden = account.role !== 'office'
  if (window.desktopDevice) {
    history.replaceState(null,'','/workbench'+location.hash)
    mountDesk(account)
  }
  showList()
  if(snapshot){
    if(snapshot.initial&&!document.body.classList.contains('in-panel'))return openOrder(snapshot.initial.order.id,false,snapshot.initial)
    return
  }
  if(document.body.classList.contains('in-panel'))return
  return refresh().then(() => {
    if (!document.body.classList.contains('in-panel') && document.body.classList.contains('desk') && orders.length && profile?.role !== 'worker' && !workspace.classList.contains('show-detail')) {
      const priority = profile.role === 'resident' ? 'repaired' : 'waiting'
      return openOrder((orders.find(o=>o.state===priority) || orders.find(o => o.state !== 'closed') || orders[0]).id,false)
    }
  }).catch(error => message(error.message,true))
}

function field(form, label, name, element) {
  const container = node('label', label)
  element.name = name
  container.append(element)
  form.append(container)
  return element
}

function option(select, value, label) {
  const element = node('option', label)
  element.value = value
  select.append(element)
}

function handleForm(form, callback) {
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const submit = event.submitter
    if (submit?.disabled) return
    if (submit) {
      submit.disabled = true
      submit.classList.add('submit-motion')
      submit.setAttribute('aria-busy','true')
    }
    try {
      message()
      const next = await callback(Object.fromEntries(new FormData(form)))
      if(!window.desktopDevice)await buttonMotion.success(submit)
      if (typeof next === 'function') await next()
    } catch (error) {
      if (!form.reportMobileError?.(error.message)) message(error.message, true)
    } finally {
      if (submit) {
        submit.disabled = false
        submit.removeAttribute('aria-busy')
      }
    }
  })
}

function adminForm(title, submit, build, callback) {
  const form = node('form', '', 'admin-form')
  if (title) form.append(node('h2', title))
  build(form)
  const action = node('button', submit)
  action.type = 'submit'
  form.append(action)
  handleForm(form, callback)
  return form
}

async function showAdministration() {
  const view = byId('administration')
  const output = node('output')
  output.setAttribute('aria-live', 'polite')
  const createHouse = adminForm('登记房屋', '保存门牌', form => {
    textField(form, '门牌', 'address', 'input', 80)
  }, async fields => {
    const { address } = await api('home-create', fields)
    message(`已登记 ${address}`)
    createHouse.reset()
  })
  const inviteStaff = adminForm('开通员工账号', '生成员工邀请码', form => {
    const select = field(form, '员工角色', 'role', node('select'))
    option(select, 'office', '物业')
    option(select, 'worker', '维修人员')
  }, async fields => {
    const invite = await api('staff-invite', fields)
    output.textContent = `邀请码 ${invite.code}，3 天内可使用 1 次。`
  })
  inviteStaff.append(output)
  const staff = node('ul')
  async function loadStaff() {
    const members = await api('staff')
    staff.replaceChildren(...members.map(member => {
      const entry = node('li', '', 'staff-row')
      const role = member.role === 'office' ? '物业' : '维修人员'
      entry.append(node('p', `${member.name}（${member.login}） · ${role} · ${member.active ? '已启用' : '已停用'}`))
      entry.append(adminForm('', member.active ? '停用账号' : '恢复账号', form => {
        textField(form, '调整原因', 'reason', 'input', 160)
      }, async fields => {
        await api('staff-status', { ...fields, id: member.id, active: !member.active })
        await loadStaff()
        message('员工权限已更新')
      }))
      return entry
    }))
    if (!members.length) staff.append(node('li', '暂无已注册的员工。', 'muted'))
  }
  view.replaceChildren(createHouse, inviteStaff, node('h2', '员工权限'), staff)
  await loadStaff()
}

function photoField(form, label) {
  const input = field(form, label + '（选填，最大 2 MB）', 'photo', node('input'))
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp'
}

function textField(form, label, name, tag, length) {
  const input = field(form, label, name, node(tag))
  input.required = true
  input.maxLength = length
}

function readImage(file) {
  if (!file?.size) return Promise.resolve(undefined)
  if (file.size > 2 * 1024 * 1024) throw new Error('图片超过 2 MB，请换一张再提交')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('无法读取图片，请重新选择'))
    reader.readAsDataURL(file)
  })
}

function back() {
  return button('返回工单列表', () => { showList(); refresh().catch(error => message(error.message, true)) }, 'secondary mobile-back')
}

async function mutate(action, payload, requestId, trigger) {
  if (busy) return
  busy = true
  trigger.disabled = true
  trigger.classList.add("submit-motion")
  trigger.setAttribute("aria-busy","true")
  try {
    message()
    const { id } = await api(action, { ...payload, requestId })
    if(!window.desktopDevice)await buttonMotion.success(trigger)
    await openOrder(id,true,null,true)
    message({ create: '报修已提交', assign: '已派单', start: '已开工', result: '维修结果已记录', confirm: '工单已完成', reopen: '已退回物业' }[action])
  } catch (error) {
    message(error.message, true)
  } finally {
    busy = false
    trigger.removeAttribute("aria-busy")
    trigger.disabled = false
  }
}

function actionForm(action, id, title, build) {
  const form = node('form')
  build(form)
  const submit = node('button', title)
  submit.type = 'submit'
  form.append(submit)
  let key = requestKey()
  form.addEventListener('change', () => { key = requestKey() })
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (busy) return
    try {
      const fields = Object.fromEntries(new FormData(form))
      const requestId = key
      fields.photo = await readImage(fields.photo)
      await mutate(action, { id, ...fields }, requestId, submit)
    } catch (error) { message(error.message, true) }
  })
  return form
}

async function openOrder(id, updateList=true, snapshot=null, changed=false) {
  const current = ++generation
  const desktop=document.body.classList.contains('desk')
  const result=snapshot||await api((desktop?'desk-order?id=':'repair?id=')+id)
  const {order}=result
  const workers=result.workers??(profile?.role === 'office' && order.state === 'waiting' ? await api('workers') : [])
  if (current !== generation) return
  if(desktop&&!snapshot){
    const index=orders.findIndex(o=>o.id===order.id)
    if(changed||index<0)orders=[order,...orders.filter(o=>o.id!==order.id)].slice(0,100)
    else orders[index]=order
  }
  selected = id
  workspace.classList.add('show-detail')
  const heading = node('h2', `#${order.id}　${order.place}`)
  heading.tabIndex = -1
  const history = node('ol', '', 'timeline')
  for (const step of order.steps) {
    const event = node('li', step.summary)
    event.append(node('time', new Date(step.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })))
    if (step.photo_key) {
      const picture = node('img')
      picture.src = `/api/photo/${id}/${step.photo_key}`
      picture.alt = '工单现场照片'
      event.append(picture)
    }
    history.append(event)
  }
  detail.replaceChildren(back(), heading, node('p', `${statuses[order.state]}　·　${order.author}`, 'muted'),
    node('p', order.body, 'description'), node('h2', '处理记录'), history)
  if (profile.role === 'office' && order.state === 'waiting') {
    if (!workers.length) detail.append(node('p', '暂时没有可派单的维修人员。'))
    else detail.append(actionForm('assign', id, '确认派单', form => {
      const select = field(form, '维修人员', 'workerId', node('select'))
      select.required = true
      option(select, '', '请选择维修人员')
      for (const worker of workers) option(select, worker.id, worker.name)
    }))
  }
  const actions = node('div', '', 'actions')
  function addAction(action, label, style) {
    const key = requestKey()
    actions.append(button(label, event => mutate(action, { id }, key, event.currentTarget), style))
  }
  if (profile.role === 'worker' && order.state === 'assigned') addAction('start', '开始维修')
  if (profile.role === 'worker' && order.state === 'working') {
    detail.append(actionForm('result', id, '提交维修结果', form => {
      const select = field(form, '结果', 'outcome', node('select'))
      option(select, 'fixed', '已修好')
      option(select, 'unfixed', '未修好')
      textField(form, '维修说明', 'body', 'textarea', 500)
      photoField(form, '维修照片')
    }))
  }
  if (profile.role === 'resident' && order.state === 'repaired') {
    addAction('confirm', '确认完成')
    addAction('reopen', '仍有问题', 'secondary')
  }
  if (actions.children.length) detail.append(actions)
  detail.append(button('刷新进度', () => openOrder(id).catch(error => message(error.message, true)), 'secondary'))
  if(document.body.classList.contains('desk') && profile.role==='resident'){
    const progress=node('div',null,'progress')
    for(const state of Object.keys(statuses)){
      const step=node('span',statuses[state])
      if(state===order.state)step.setAttribute('aria-current','step')
      progress.append(step)
    }
    heading.after(progress)
  }
  if (!document.body.classList.contains('desk')) heading.focus({ preventScroll: true })
  const drawer=detail.closest('dialog')
  if(drawer){
    drawer.prepend(byId('feedback'))
    if(!drawer.open)drawer.showModal()
    drawer.scrollTop=0
  }else if(updateList && document.body.classList.contains('desk') && innerWidth<900)detail.scrollIntoView({block:'start'})
  if (updateList&&!desktop) await refresh()
  else renderOrders()
}

byId('new-repair').addEventListener('click', () => {
  generation++
  selected = undefined
  message()
  workspace.classList.add('show-detail')
  detail.replaceChildren(back(), node('h2', '提交公共设施报修'), actionForm('create', undefined, '提交报修', form => {
    textField(form, '报修地点', 'place', 'input', 80)
    textField(form, '问题描述', 'body', 'textarea', 500)
    photoField(form, '现场照片')
  }))
  if(document.body.classList.contains('desk')) {renderOrders();detail.scrollIntoView({block:'nearest'});detail.querySelector('input').focus({preventScroll:true})}
})
function chooseAuth(registering) {
  message()
  byId('register').hidden = byId('welcome-card').hidden = true
  byId('auth-tabs').hidden = false
  byId('login').hidden = registering
  byId('classroom').hidden = !registering
  Array.from(byId('auth-tabs').children).forEach((button,i) => button.setAttribute('aria-pressed', String(i === Number(registering))))
}
byId('auth-tabs').children[0].onclick = () => chooseAuth(false)
byId('auth-tabs').children[1].onclick = () => chooseAuth(true)
const experiences = {
  resident: ['随机分配虚拟住址，体验报修和邻里互助','欢迎入住','开启社区生活'],
  office: ['受理报修、派发工单，发布课堂社区通知','滨和花园物业中心','进入物业工作台'],
  worker: ['查看分配给你的工单，提交维修结果','滨和花园维修团队','进入维修工作台']
}
byId('classroom').onchange = event => {
  if (event.target.name === 'role') byId('role-hint').textContent = experiences[event.target.value][0]
}
handleForm(byId('classroom'), async fields => {
  if (fields.confirm !== fields.password) throw new Error('两次密码不一致，请重新输入')
  const account = await api('classroom', fields)
  return () => {
    byId('classroom').reset()
    byId('classroom').hidden = byId('auth-tabs').hidden = true
    const card = byId('welcome-card')
    const [,place,action] = experiences[account.role]
    card.querySelector('h2').textContent = account.role === 'resident' ? '欢迎入住！' : '欢迎加入！'
    card.querySelector('i').className = 'bird ' + account.role
    card.querySelector('strong').textContent = account.name
    card.querySelector('p').textContent = account.address ? '虚拟住址 · ' + account.address : place
    const enter = card.querySelector('button')
    enter.textContent = action
    enter.onclick = () => window.desktopDevice ? showProfile(account) : location.replace(account.role === 'resident' ? '/' : '/#/pages/me/index')
    if(!window.desktopDevice) card.querySelector("h2").textContent = ({resident:"欢迎入住滨和花园", office:"欢迎加入物业服务团队",worker:"欢迎加入维修服务团队"})[account.role]
    card.hidden = false
    enter.focus()
    window.scrollTo(0,0)
  }
})
handleForm(byId('login'), async fields => {
  const account = await api('login', fields)
  return () => showProfile(account)
})
handleForm(byId('register'), async fields => {
  const account = await api('register', fields)
  return () => showProfile(account)
})
byId('show-register').addEventListener('click', () => {
  message()
  byId('auth-tabs').hidden = byId('login').hidden = true
  byId('register').hidden = false
  byId('register').elements.code.focus()
})
byId('show-login').addEventListener('click', () => { message(); showLogin() })

const issueResident = byId('issue-resident')
let inviteRequest = requestKey()
handleForm(byId('find-home'), async ({ query }) => {
  issueResident.hidden = true
  byId('resident-code').textContent = ''
  const rooms = await api('invite-homes?q=' + encodeURIComponent(query))
  if (!rooms.length) return message('找不到符合的房屋。请核对门牌，或联系管理员登记。')
  const select = issueResident.elements.homeId
  select.replaceChildren()
  for (const room of rooms) option(select, room.id, room.address)
  inviteRequest = requestKey()
  issueResident.hidden = false
})
issueResident.addEventListener('change', () => {
  inviteRequest = requestKey()
  byId('resident-code').textContent = ''
})
handleForm(issueResident, async fields => {
  const invite = await api('resident-invite', { ...fields, requestId: inviteRequest })
  byId('resident-code').textContent = `${invite.address}的邀请码 ${invite.code}，剩余 ${invite.usesLeft} 次。`
  inviteRequest = requestKey()
})
byId('logout').addEventListener('click', async () => {
  try { await api('logout', {}); message(); showLogin() }
  catch (error) { message(error.message, true) }
})
byId('refresh').addEventListener('click', () => refresh().catch(error => message(error.message, true)))
setInterval(() => {
  if (profile && profile.role !== 'admin' && !document.hidden && !busy && !document.body.classList.contains('in-panel') && !listRequest) refresh().catch(error => message(error.message, true))
}, 6000)
// No session cookie was sent with this non-cacheable document.
if (document.documentElement.hasAttribute('data-guest')) showLogin()
else if(window.desktopDevice&&['/','/workbench'].includes(location.pathname)&&!location.hash){
  api('desk-start').then(snapshot=>showProfile(snapshot.account,snapshot),
    ()=>api('session').then(account=>showProfile(account))).catch(()=>showLogin())
}else api('session').then(account=>showProfile(account)).catch(() => showLogin())

byId('peek').onclick = event => {
  const show = event.target.getAttribute('aria-pressed') !== 'true'
  for (const field of document.querySelectorAll('#classroom [autocomplete="new-password"]')) field.type = show ? 'text' : 'password'
  event.target.setAttribute('aria-pressed', String(show))
  event.target.textContent = show ? '隐藏密码' : '显示密码'
}
byId('classroom').addEventListener('reset',()=>{if(byId('peek').getAttribute('aria-pressed')==='true') byId('peek').click()})

if (!window.desktopDevice) {
  byId('peek').hidden = true
  const form = byId('classroom'), confirm = form.elements.confirm
  const forms = [byId('login'),form,byId('register')]
  function resetAuthErrors(){
    forms.forEach(clearFieldAlert)
    document.querySelectorAll('.pass-wrap [aria-pressed=true]').forEach(eye=>eye.click())
  }
  for(const id of ['auth-tabs','show-register','show-login']) byId(id).addEventListener('click',resetAuthErrors)
  for(const entry of forms){
    const fields=entry.elements
    let changed
    function show(keys,text) {
      clearFieldAlert(entry)
      message()
      return fieldAlert(entry,keys.map(key=>fields.namedItem(key)),text)
    }
    entry.reportMobileError=text=>{
      if(entry.hidden || changed)return true
      if(/课堂体验无需邀请码/.test(text))return false
      if(/账号或密码/.test(text))return show(['login','password'],text)
      for(const [pattern,key] of [[/两次密码/,'confirm'],[/密码/,'password'],[/邀请码/,'code'],[/账号|用户名/,'login'],[/电话|手机/,'phone'],[/姓名|昵称/,'name']]){
        if(pattern.test(text))return show([key],text)
      }
      return false
    }
    entry.addEventListener('reset',()=>clearFieldAlert(entry))
    entry.addEventListener('input',e=>{
      changed=true
      if(e.target.hasAttribute('aria-errormessage') || (e.target.name==='password' && fields.confirm?.value===fields.password.value))clearFieldAlert(entry)
    })
    entry.addEventListener('invalid',e=>{
      e.preventDefault()
      if(e.target!==entry.querySelector(':invalid'))return
      const el=e.target
      const name=el.closest('label').firstChild.textContent.trim()
      show([el.name],el.validity.valueMissing?'请填写'+name:el.validity.tooShort?name+'至少需要 '+el.minLength+' 位':'请检查'+name+'格式')
    },true)
    entry.addEventListener('submit',e=>{
      clearFieldAlert(entry)
      changed=false
      if(entry===form && confirm.value!==fields.password.value){
        e.preventDefault()
        e.stopImmediatePropagation()
        show(['confirm'],'两次密码不一致，请重新输入')
      }
    },true)
    if(entry===form)confirm.onblur=()=>{
      if(confirm.value && confirm.value!==fields.password.value)show(['confirm'],'两次密码不一致，请重新输入')
    }
  }
  for(const input of document.querySelectorAll('form input[type=password]')){
    const wrap = document.createElement('span'), eye = document.createElement('button')
    wrap.className='pass-wrap'
    input.before(wrap)
    wrap.append(input,eye)
    eye.type='button'
    eye.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M4 4L20 20"/></svg>'
    function reveal(on){
      input.type=on?'text':'password'
      eye.setAttribute('aria-label',(on?'隐藏':'显示')+(input===confirm?'确认密码':'密码'))
      eye.setAttribute('aria-pressed',String(on))
    }
    eye.onmousedown=e=>e.preventDefault()
    eye.onclick=()=>reveal(input.type==='password')
    input.form.addEventListener('reset',()=>reveal(false))

    reveal(false)
  }
}

// Keep the desktop entry and administrator console on their original layout.
if(!window.desktopDevice){
  for(const id of ['login','classroom','register']){
    const form=byId(id)
    const group=document.createElement('div')
    group.className='entry-fields'
    const labels=[...form.querySelectorAll(':scope > label')]
    labels[0].before(group)
    for(const row of labels){
      const input=row.querySelector('input')
      const name=row.firstChild.textContent.trim()
      input.setAttribute('aria-label',name)
      input.placeholder=name
      row.firstChild.remove()
      row.dataset.field=input.name
      group.append(row)
    }
    if(id==='register'){
      const second=group.cloneNode(false)
      second.append(...labels.slice(3))
      group.after(second)
    }
    if(id!=='login'){
      form.querySelector('h2')?.remove()
      const bar=document.createElement('div')
      bar.className='entry-bar'
      const back=document.createElement('button')
      back.type='button';back.setAttribute('aria-label','返回登录');back.textContent='‹'
      back.onclick=()=>byId('auth-tabs').firstElementChild.click()
      bar.append(back,id==='register'?'邀请码加入':'注册')
      if(id==='register')form.prepend(bar)
      else {bar.id='signup-title';byId('auth-tabs').before(bar)}
    }
  }
}
