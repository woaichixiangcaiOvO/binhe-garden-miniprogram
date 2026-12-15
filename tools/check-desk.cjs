// Run from the repository root. Supply BINHE_PLAYWRIGHT_PATH when Playwright is provided by the host.
const {chromium}=require(process.env.BINHE_PLAYWRIGHT_PATH || 'playwright')
const fs=require('node:fs')
const path=require('node:path')
const output=process.env.BINHE_CHECK_OUTPUT || path.join(require('node:os').tmpdir(),'binhe-page-audit')
fs.mkdirSync(output,{recursive:true})
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const base='http://127.0.0.1:43185'
const password=randomUUID()
const child=spawn(process.execPath,['web/server.cjs'],{env:{...process.env,PORT:'43185',BINHE_WEB_DATA:'memory://',BINHE_ADMIN_LOGIN:'admin',BINHE_ADMIN_PASSWORD:password},stdio:['ignore','pipe','inherit']})
function client(){
 let cookie=''
 const request=async(action,data)=>{
  const r=await fetch(base+'/api/'+action,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',Cookie:cookie},body:data&&JSON.stringify(data)})
  const next=r.headers.getSetCookie();if(next.length)cookie=next.map(c=>c.split(';')[0]).join('; ')
  const result=await r.json();assert.equal(r.status,200,JSON.stringify({action,result}));return result
 }
 request.cookie=()=>cookie
 return request
}
;(async()=>{
 let browser
 try{
 await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Server failed')})])
 const admin=client();await admin('login',{login:'admin',password});await admin('home-create',{address:'3幢2单元301室'})
 const account={}
 for(const role of ['office','worker']){
 const code=await admin('staff-invite',{role})
 account[role]=client()
 await account[role]('register',{login:role,password,name:role,code:code.code})
 }
 const homes=await account.office('invite-homes?q='+encodeURIComponent('3幢'))
 const invite=await account.office('resident-invite',{homeId:homes[0].id,uses:3,days:3,requestId:randomUUID()})
 account.resident=client();await account.resident('register',{login:'resident',password,name:'住户',code:invite.code})
 const call=async(role,action,data={})=>{const response=await account[role]('community',{action,data});assert.equal(response.ok,true,response.message);return response.value}
 await call('office','noticePublish',{kind:'daily',title:'社区服务通知',body:'公共设施请从首页报修',requestId:randomUUID()})
 await call('office','noticePublish',{kind:'daily',title:'公共区域临时维护通知'.repeat(3),body:'园区东侧道路施工，请绕行。'.repeat(20),requestId:randomUUID()})
 await call('office','noticePublish',{kind:'daily',title:'周末活动提醒',body:'社区活动室开放。',requestId:randomUUID()})
 browser=await chromium.launch({channel:'msedge'})
 async function page(role,width=1440){
  const p=await browser.newPage({viewport:{width,height:920},...(width<900?{userAgent:'Mozilla/5.0 (iPhone) Mobile Safari'}:{})})
  p.setDefaultTimeout(4500)
  p.on('pageerror',e=>console.log(e.message))
  await p.goto(base)
  await p.locator('#login [name=login]').fill(role)
  await p.locator('#login [name=password]').fill(password)
  await p.locator('#login button[type=submit]').click()
  await p.waitForSelector(width<900?'#native-page view':'.river')
  return p
 }
 async function snap(p,role){
  await p.screenshot({path:path.join(require('os').tmpdir(),'desk-'+role+'.png')})
  console.log(role,await p.evaluate(()=>[document.documentElement.scrollWidth,document.body.innerText.slice(-135)]))
 }
 const r=await page('resident')
 await r.click('#new-repair')
 await r.fill('#detail [name=place]','3幢公共楼道')
 await r.fill('#detail textarea','楼道灯不亮')
 await r.click('#detail button[type=submit]')
 await r.waitForSelector('#orders button')
 await snap(r,'resident')
 await r.locator('.rail').getByText('我的报修').click()
 assert.equal(await r.locator('.rail .db[aria-current=true]').innerText(),'我的报修')
 await r.click('#orders button')
 await r.fill('#findOrder','不存在的楼号')
 await r.waitForSelector('#orders .empty-list')
 assert.equal(await r.locator('#detail').isVisible(),false)
 await r.fill('#findOrder','')
 await r.locator('.rail').getByText('社区首页').click()
 const o=await page('office')
 const reads=[]
 o.on('request',request=>{
  const path=new URL(request.url()).pathname
  if(path.startsWith('/api/'))reads.push(path)
 })
 await o.goto(base+'/')
 await o.waitForSelector('#detail select')
 assert.deepEqual(reads,['/api/desk-start'])
 reads.length=0
 await o.click('#orders button')
 await o.waitForSelector('#orders button:not([aria-busy])')
 assert.deepEqual(reads,['/api/desk-order'])
 console.log('DESKTOP REQUEST COUNT PASS')
 await o.selectOption('#detail select',{index:1})
 await snap(o,'office')
 await o.click('#detail button[type=submit]')
 await o.waitForSelector('#orders .assigned')
 const w=await page('worker')
 await w.click('.board button')
 await w.waitForSelector('.task-drawer[open]')
 await w.keyboard.press('Escape')
 await w.waitForSelector('.task-drawer',{state:'hidden'})
 await w.click('.board button')
 await w.getByText('开始维修',{exact:true}).click()
 await w.fill('#detail textarea','灯已更换')
 await snap(w,'worker')
 await w.click('#detail button[type=submit]')
 await w.waitForSelector('#orders .repaired')
 await w.locator('#detail .mobile-back').click()
 await w.waitForSelector('.task-drawer',{state:'hidden'})
 await snap(w,'board')
 await account.resident('create',{place:'北侧楼道'.repeat(12),body:'照明线路需要检查'.repeat(36),requestId:randomUUID()})
 await r.click('#refresh')
 await r.waitForSelector('#orders .waiting')
 await r.click('#orders .waiting')
 await r.waitForSelector('#detail .description')
 await o.click('#refresh')
 await o.waitForSelector('#orders .waiting')
 for(const width of [390,768,900,1024,1366]){
  for(const d of [r,o,w]){
   await d.setViewportSize({width,height:768})
   assert.equal(await d.evaluate(()=>document.documentElement.scrollWidth),width)
  }
 }
 console.log('DESKTOP WIDTHS PASS')
 await r.reload()
 await r.getByText('确认完成',{exact:true}).click()
 await r.waitForSelector('#orders .closed')
 await snap(r,'many')
 const community=r.frameLocator('#desk-content')
 await r.locator('.news .db').filter({hasText:'公共区域临时维护'}).click()
 await community.locator('.notice-index button').nth(2).waitFor()
 assert.match(await community.locator('.notice-reader').innerText(),/园区东侧道路/)
 await community.locator('.notice-index button').filter({hasText:'周末活动提醒'}).click()
 assert.match(await community.locator('.notice-reader').innerText(),/社区活动室开放/)
 assert.equal(await community.locator('.notice-reader>:visible').count(),1)
 await snap(r,'reader')
 await r.locator('.rail').getByText('设施地图').click()
 await community.locator('.guide-pin').filter({hasText:'充电桩'}).click()
 await community.locator('.facility[aria-expanded=true]').filter({hasText:'地下车库'}).waitFor()
 await community.locator('.map-search input').fill('健身')
 await community.locator('.guide-pin').filter({hasText:'健身区'}).waitFor()
 assert.equal(await community.locator('.guide-pin').count(),1)
 await r.locator('.rail').getByText('个人中心').click()
 await community.locator('.large-switch').click()
 await r.locator('body.desk-large').waitFor()
 await r.click('.desk-return')
 await snap(r,'largeHome')
 console.log('DESKTOP READER MAP TYPE PASS')
 const phone=await page('resident',390)
 await snap(phone,'phone')
 await phone.goto(base+'/workbench')
 await phone.waitForSelector('#native-page view')
 assert.equal(await phone.locator('.rail').count(),0)
 for(const desktop of [o,w]){
  for(const label of ['社区公告','邻里交流','社区活动','个人中心']){
   await desktop.locator('.rail').getByText(label).click()
   await desktop.frameLocator('#desk-content').locator('#native-page .page').waitFor()
   await desktop.frameLocator('#desk-content').locator('#native-tabs').waitFor({state:'hidden'})
  }
  await desktop.click('.desk-return')
  await desktop.waitForSelector('.river')
 }
 console.log('STAFF PANELS PASS')
 const c=await browser.newPage({viewport:{width:1024,height:768}})
 c.setDefaultTimeout(6000)
 await c.goto(base+'/login')
 const response=await c.evaluate(async password=>(await fetch('/api/classroom',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'deskuser',role:'resident',password,confirm:password})})).status,password)
 assert.equal(response,200)
 await c.goto(base)
 for(const role of ['office','worker','resident']){
  await c.selectOption('.rail select',role)
  await c.waitForSelector('body[data-role='+role+'] .river')
  assert.equal(await c.evaluate(()=>document.documentElement.scrollWidth),1024)
 }

 const panel=c.frameLocator('#desk-content')
 for(const route of ['notices','neighbors','activities','map','me']){
  await c.goto(base+'/#/pages/'+route+'/index')
  await panel.locator('#native-page[data-route="'+route+'"] .page').waitFor()
  await c.waitForSelector('.rail')
  await panel.locator('#native-tabs').waitFor({state:'hidden'})
  await c.waitForTimeout(450)
  console.log(route,await panel.locator('body').evaluate(b=>[b.scrollWidth,b.clientWidth,b.innerText.slice(0,60)]))
  await snap(c,route)
  if(route==='activities'){
   for(const large of [false,true]){
    await c.evaluate(v=>localStorage.setItem('binhe.garden.formal.large',JSON.stringify(v)),large)
    await c.reload()
    await panel.locator(large?'.activity-page.large':'.activity-page:not(.large)').waitFor()
    for(const width of [1366,1024,390,320]){
     await c.setViewportSize({width,height:768})
     const tabs=panel.locator('.activity-filter')
     const rects=await tabs.evaluateAll(list=>list.map(el=>{
      const range=document.createRange()
      range.selectNodeContents([...el.childNodes].find(n=>n.nodeType===3||!n.classList.contains('selection-capsule')))
      return [el.offsetTop,range.getBoundingClientRect().width<=el.clientWidth+1]
     }))
     assert.equal(rects.length,4)
     assert.ok(rects.every(([top,fits])=>top===rects[0][0]&&fits),JSON.stringify(rects))
     await tabs.nth(1).click()
     await panel.locator('.activity-filter.selected .selection-capsule').waitFor()
     await tabs.first().click()
     if(width===1024){await c.waitForTimeout(400);await snap(c,large?'largeTabs':'normalTabs')}
    }
   }
   await c.evaluate(()=>localStorage.removeItem('binhe.garden.formal.large'))
   await c.setViewportSize({width:1024,height:768})
   console.log('ACTIVITY CAPSULE PASS')
  }
  if(route==='neighbors'){
    await panel.getByText('邻里互助',{exact:true}).click()
    await panel.getByText('兴趣小组',{exact:true}).click()
    await panel.getByText('邻里动态',{exact:true}).click()
    await panel.getByText(/发布动态/).first().click()
    await panel.locator('[data-route=post] .page').waitFor()
    await panel.locator('#native-back').click()
    await panel.locator('[data-route=neighbors] .page').waitFor()
  }
 }
 await c.setViewportSize({width:390,height:800})
 await c.waitForSelector('.desk-menu')
 await c.click('.desk-menu')
 await c.locator('.rail').getByText('社区公告').click()
 await panel.locator('#native-page[data-route="notices"] .page').waitFor()
 await c.click('.desk-return')
 await c.waitForSelector('.river')
 console.log('NARROW',await c.evaluate(()=>document.documentElement.scrollWidth))
 await c.setViewportSize({width:1280,height:850})
 await c.click('#logout')
 await c.waitForSelector('#login')
 await c.waitForTimeout(500)
 await snap(c,'login')
 await c.locator('#auth-tabs').getByText('注册').click()
 await c.waitForSelector('#classroom')
 await c.waitForTimeout(500)
 await snap(c,'register')
 await c.goto(base+'/#/pages/neighbors/index')
 await c.waitForSelector('#login')
 await c.fill('#login [name=login]','deskuser')
 await c.fill('#login [name=password]',password)
 await c.click('#login button[type=submit]')
 await panel.locator('[data-route=neighbors] .neighbor-tabs').waitFor()
 await c.reload()
 await panel.locator('[data-route=neighbors] .neighbor-tabs').waitFor()
 console.log('DEEP LINK LOGIN PASS')
 console.log('CLASSROOM PASS')
 }finally{await browser?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1})
