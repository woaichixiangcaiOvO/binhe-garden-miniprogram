const deskNames = {resident:'住户端',office:'物业管理端',worker:'维修端'}
const paths = {
 home:'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
 list:'M8 5H4v16h16V5h-4M8 3h8v5H8zM8 12h8m-8 4h5',
 news:'M3 9h5l12-5v16L8 15H3zM8 9v6l2 6H6l-2-6',
 people:'M2 20v-2a6 5 0 0 1 12 0v2M11 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M16 4a3 3 0 0 1 0 6m1 3q5 0 5 7',
 plus:'M12 5v14M5 12h14M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
 user:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0Z',
 clock:'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
 done:'M7 12l3 3 7-7M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0'
}
function deskButton(icon,label,run){
 const b=button(label,run,'db')
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 svg.setAttribute('viewBox','0 0 24 24')
 const path=document.createElementNS(svg.namespaceURI,'path')
 path.setAttribute('d',paths[icon])
 svg.append(path)
 b.prepend(svg)
 return b
}
function community(page){location.href='/?from=desk#/pages/'+page+'/index'}
let deskQuery='',deskState='',deskKey
function mountDesk(account){
 const role=account.role
 document.body.classList.add('desk')
 const main=document.querySelector('main')
 const side=node('aside',null,'rail')
 const logo=node('div','钱塘滨和花园','brand')
 logo.prepend(node('i',null,'bird '+role))
 logo.append(node('small',deskNames[role]))
 const listLabel={resident:'我的报修',office:'工单管理',worker:'维修记录'}[role]
 const list=()=>{deskState=role==='worker'?'closed':'';byId('findOrder').value=deskQuery='';showList();workspace.scrollIntoView()}
 const nav=()=>deskButton('list',listLabel,list)
 const notices=()=>deskButton('news','社区公告',()=>community('notices'))
 const neighbors=()=>deskButton('people','邻里交流',()=>community('neighbors'))
 side.append(logo,deskButton('home',role==='resident'?'社区首页':'工作台',()=>location.reload()),nav(),notices(),neighbors(),
 deskButton('clock','社区活动',()=>community('activities')),deskButton('user','个人中心',()=>community('me')))
 if(account.classroom){
  const sel=node('select')
  sel.setAttribute('aria-label','切换体验身份')
  for(const [id,name] of Object.entries(deskNames)) option(sel,id,name)
  sel.value=role
  sel.onchange=async()=>{
   sel.disabled=true
   try{await api('experience-role',{role:sel.value});location.reload()}
   catch(e){message(e.message,true);sel.value=role;sel.disabled=false}
  }
  side.append(node('small','切换体验身份'),sel)
 }
 side.append(byId('logout'))
 document.body.prepend(side)
 byId('community-entry').hidden=true
 document.title=byId('header-title').textContent=(role==='resident'?'社区首页':'工作台')+' · 钱塘滨和花园'
 const search=node('input')
 search.id='findOrder';search.type='search';search.placeholder='搜索工单编号、地点或描述'
 search.oninput=()=>{deskQuery=search.value.trim().toLowerCase();paintDesk()}
 byId('account').before(search)
 const hero=node('section',null,'river')
 hero.append(node('h1','你好，'+account.name),node('p','正在读取工单…'),node('i',null,'bird '+role))
 const strip=node('div',null,'strip')
 main.prepend(hero,strip)
 main.append(byId('resident-invitations'))
 if(role==='resident'){
  strip.append(deskButton('plus','我要报修',()=>byId('new-repair').click()),nav(),notices(),neighbors())
  const news=node('section',null,'news panel')
  news.append(node('h2','社区公告'),node('p','正在读取公告…'))
  workspace.append(news)
  api('community',{action:'notices',data:{}}).then(({ok,value:items,message})=>{
   if(!ok)throw Error(message)
   news.lastChild.remove()
   for(const item of items.slice(0,3)){
    const row=button(item.title,()=>community('notices'),'db')
    row.append(node('small',item.body))
    news.append(row)
   }
   if(!items.length)news.append(node('p','暂无社区公告'))
   news.append(notices())
  }).catch(e=>news.lastChild.textContent=e.message)
 }
 if(role==='worker')strip.remove()
 byId('office-filters').hidden=false
 byId('list-title').textContent=role==='worker'?'我的任务':role==='resident'?'报修进度':'工单列表'
}
function paintDesk(){
 const key=JSON.stringify([deskQuery,deskState,selected,orders])
 if(key===deskKey)return
 deskKey=key
 const {role}=profile
 const worker=role==='worker'
 const counts=s=>orders.filter(o=>o.state===s).length
 const active=orders.length-counts('closed')
 document.querySelector('.river p').textContent=role==='resident'?
 [profile.address,active?'有 '+active+' 份报修正在处理':'暂无进行中的报修'].filter(Boolean).join('　·　'):
 worker?'待开工 '+counts('assigned')+' 项　·　维修中 '+counts('working')+' 项':'待派单 '+counts('waiting')+' 项　·　在办工单 '+active+' 项'
 function choose(s){deskState=s;showList();workspace.scrollIntoView({block:'nearest'})}
 if(role==='office')document.querySelector('.strip').replaceChildren(...['waiting','working','repaired','closed'].map((s,i)=>{
  const b=deskButton(['list','clock','news','done'][i],['待派单','维修中','待确认','已完成'][i],()=>choose(s))
  b.append(node('b',String(counts(s))))
  return b
 }))
 const filters=worker?[['','进行中'],['closed','已完成']]:[['','全部'],...Object.entries(statuses)]
 byId('office-filters').replaceChildren(...filters.map(([s,t])=>{
  const b=button(t,()=>choose(s),'filter-button')
  b.setAttribute('aria-pressed',String(s===deskState))
  return b
 }))
 const visible=orders.filter(o=>(!deskState||o.state===deskState)&&('#'+o.id+' '+o.body+' '+o.place).toLowerCase().includes(deskQuery))
 function entry(o){
  const b=button('',()=>openOrder(o.id).catch(e=>message(e.message,true)))
  b.setAttribute('aria-current',String(selected===o.id))
  const copy=node('span',null,'order-copy')
  copy.append(node('strong',o.body),node('span','#'+o.id+'　'+o.place,'muted'))
  b.append(copy,node('span',statuses[o.state],'status '+o.state))
  return b
 }
 const board=worker&&!deskState
 const ul=byId('orders')
 ul.classList.toggle('board',board)
 ul.replaceChildren()
 if(board){
  for(const state of ['assigned','working','repaired']){
   const col=node('li')
   const rows=visible.filter(o=>o.state===state)
   col.append(node('h3',statuses[state]+'　'+rows.length),...rows.map(entry))
   if(!rows.length)col.append(node('p','暂无任务','muted'))
   ul.append(col)
  }
 }else{
  for(const o of visible){const li=node('li');li.append(entry(o));ul.append(li)}
  if(!visible.length)ul.append(node('li',deskQuery||deskState?'没有符合条件的工单':'暂无工单','muted empty-list'))
 }
}

