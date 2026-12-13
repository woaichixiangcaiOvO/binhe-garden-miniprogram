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
const base='http://127.0.0.1:43183'
const password=randomUUID()
const child=spawn(process.execPath,['web/server.cjs'],{env:{...process.env,PORT:'43183',BINHE_WEB_DATA:'memory://',BINHE_ADMIN_LOGIN:'admin',BINHE_ADMIN_PASSWORD:password},stdio:['ignore','pipe','inherit']})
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
 for(let i=0;i<12;i++){
  const code=await admin('staff-invite',{role:'worker'})
  await client()('register',{login:'extra-worker-'+i,password,name:'维修人员'+String(i).padStart(2,'0'),code:code.code})
 }
 const call=async(role,action,data={})=>{const response=await account[role]('community',{action,data});assert.equal(response.ok,true,response.message);return response.value}
 const repairId=await call('resident','create',{place:'公共楼道',body:'已存在的工单',requestId:randomUUID()})
const aidId=await call('resident','aidCreate',{title:'借一把螺丝刀',body:'修理家中小物件',requestId:randomUUID()})
await call('office','noticePublish',{kind:'daily',title:'社区服务通知',body:'公共设施请从首页报修',requestId:randomUUID()})
await call('resident','activityCreate',{category:'badminton',title:'周末羽毛球',place:'园区球场',date:'2027-01-10',clock:'09:00',capacity:4,requestId:randomUUID()})
await call('resident','postPublish',{body:'花园里的新鲜事',requestId:randomUUID()})
const fixtureSource=require('node:fs').readFileSync('tests/formal-service.test.cjs','utf8')
const start=fixtureSource.indexOf('function wordDocument')
const end=fixtureSource.indexOf("\ntest(",start)
const generators=new Function('deflateRawSync',fixtureSource.slice(start,end)+';return {wordDocument,pdfDocument}')(require('node:zlib').deflateRawSync)
const draft={id:randomUUID(),name:'通知.docx'}
const upload=await call('office','noticeDocumentUpload',draft)
const uploaded=await fetch(base+upload.url,{method:'PUT',headers:{'Content-Type':upload.type},body:generators.wordDocument('3幢检修通知')})
assert.equal(uploaded.status,200)
const document=await call('office','noticeDocumentRead',draft)
assert.equal(document.text,'3幢检修通知')
const noticeId=await call('office','noticePublish',{kind:'daily',title:'带文档通知',body:'3幢检修通知',document:document.document,requestId:randomUUID()})
const attachment=await call('resident','noticeDocument',{id:noticeId})
assert.equal((await fetch(base+attachment.url)).status,200)
console.log('DOCX SIGNED UPLOAD EXTRACTION PUBLICATION DOWNLOAD PASS')
const pdfDraft={id:randomUUID(),name:'通知.pdf'}
const pdfUpload=await call('office','noticeDocumentUpload',pdfDraft)
await fetch(base+pdfUpload.url,{method:'PUT',headers:{'Content-Type':pdfUpload.type},body:generators.pdfDocument('通知内容')})
const pdfRead=await call('office','noticeDocumentRead',pdfDraft)
await call('office','noticePublish',{kind:'daily',title:'带PDF通知',body:'PDF文档',document:pdfRead.document,requestId:randomUUID()})
console.log('HOME',await call('resident','home',{includeMessages:true}))
 browser=await chromium.launch({channel:'msedge'})
 const errors=[]
 async function pageFor(role){
  const context=await browser.newContext({viewport:{width:390,height:844}})
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.addInitScript(() => {
   document.addEventListener('animationstart', e => {
    if (e.animationName === 'submit-tick') sessionStorage.setItem('tested-submit-tick','yes')
   })
  })
  await page.goto(base+'/login')
  await page.locator('#login [name=login]').fill(role)
  await page.locator('#login [name=password]').fill(password)
  await page.locator('#login button[type=submit]').click()
  await page.waitForURL(base+'/')
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('tested-submit-tick')),'yes')
  await page.locator('.welcome-title').filter({hasText:'钱塘滨和花园'}).waitFor()
  return page
 }
 const resident=await pageFor('resident')
 const headings=resident.locator('.home-display-title')
 await headings.nth(2).waitFor()
 assert.deepEqual(await headings.allTextContents(),['钱塘滨和花园','我正在办','近期活动'])
 const renderedFont=await headings.evaluateAll(elements=>{
  const family=getComputedStyle(document.body).fontFamily
  return elements.map(element=>{
   const style=getComputedStyle(element)
   return [style.fontFamily===family,style.fontWeight,style.color]
  })
 })
 const nighttime=await resident.locator('#native-page').getAttribute('data-light')==='night'
 const expectedFont=Array(3).fill([true,'600','rgb(29, 29, 31)'])
 if(nighttime)expectedFont[0]=[true,'600','rgb(255, 255, 255)']
 assert.deepEqual(renderedFont,expectedFont)
 assert.deepEqual(await resident.evaluate(()=>[5,6,10,16,19].map(h=>{setLight(h);return document.querySelector('#native-page').dataset.light})),['night','dawn','day','dusk','night'])
 await resident.evaluate(()=>setLight(new Date().getHours()))
 const accents=await resident.locator('.service-icon').evaluateAll(icons=>icons.map(icon=>getComputedStyle(icon).backgroundColor))
 assert.deepEqual(accents,Array(4).fill('rgb(0, 122, 255)'))
 const selectedTab=resident.locator('#native-tabs button[aria-current=true] img')
 assert.equal(await selectedTab.evaluate(img=>getComputedStyle(img).backgroundColor),'rgb(0, 122, 255)')
 assert.equal(await resident.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(245, 247, 250)')
 console.log('HOME TYPOGRAPHY, BLUE NAVIGATION AND SERVICE PALETTE PASS')
 if(process.argv.includes('--viewport-audit')){
  await require('./audit-embedded-viewport.cjs')({browser,resident,pageFor,repairId,base,output,errors})
  return
 }
 if(process.argv.includes('--controls-audit')){
  await require('./audit-native-controls.cjs')({browser,resident,pageFor,call,client,account,admin,invite,repairId,aidId,base,password,output,errors})
  return
 }
 async function checkAidCapsule(){
  const measurements=[]
  let emptyAid=false
  const aidResponse=async route=>{
   if(emptyAid && route.request().postDataJSON()?.action==='aidBoard')return route.fulfill({json:{ok:true,value:[]}})
   return route.continue()
  }
  await resident.route('**/api/community',aidResponse)
  for(const state of ['populated','empty'])for(const width of [320,390,500,1280])for(const large of [false,true]){
   emptyAid=state==='empty'
   await resident.setViewportSize({width,height:844})
   await resident.evaluate(large=>localStorage.setItem('binhe.garden.formal.large',JSON.stringify(large)),large)
   await resident.goto(base+'/#/pages/neighbors/index');await resident.reload()
   await resident.getByRole('button',{name:'邻里互助',exact:true}).click()
   await resident.getByText(emptyAid?'这里还没有互助记录':'借一把螺丝刀',{exact:true}).waitFor()
   assert(await resident.locator('.neighbor-tab').evaluateAll(tabs=>tabs.every(t=>getComputedStyle(t,'::before').content==='none')))
   const capsule=resident.getByRole('button',{name:'＋ 发布无偿求助',exact:true})
   const bounds=await capsule.evaluate(e=>{
    const r=e.getBoundingClientRect(),main=document.querySelector('#native-page').getBoundingClientRect()
    return {left:r.left,right:r.right,width:r.width,mainLeft:main.left,mainRight:main.right,mainWidth:main.width,radius:parseFloat(getComputedStyle(e).borderRadius)}
   })
   measurements.push({state,viewportWidth:width,large,...bounds})
   assert.ok(bounds.left>=bounds.mainLeft,JSON.stringify(measurements.at(-1)))
   assert.ok(bounds.right<=bounds.mainRight,JSON.stringify(measurements.at(-1)))
   assert.ok(bounds.width<bounds.mainWidth*.8,JSON.stringify(measurements.at(-1)))
   assert.ok(bounds.radius>20)
   await resident.screenshot({path:path.join(output,'aid-capsule-'+state+'-'+width+'-'+large+'.png')})
   await capsule.click()
   await resident.locator('#native-title').filter({hasText:'发布无偿求助'}).waitFor()
   await resident.locator('#native-back').click()
   await capsule.waitFor()
  }
  await resident.unroute('**/api/community',aidResponse)
  fs.writeFileSync(path.join(output,'aid-capsule-audit.json'),JSON.stringify(measurements,null,2))
  console.log('AID CAPSULE WIDTH AND CLICK PASS',measurements.length)
 }
 await checkAidCapsule()
 if(process.argv.includes('--capsule-only')){assert.deepEqual(errors,[]);return}
 await resident.setViewportSize({width:390,height:844})
 await resident.goto(base+'/#/pages/home/index');await resident.reload()
 await resident.screenshot({path:path.join(output,'home.png'),fullPage:true})
 assert.equal(await resident.getByText('常用服务',{exact:true}).count(),1)
 await resident.getByRole('button',{name:'公共设施报修',exact:true}).click()
 await resident.getByRole('button',{name:'我要报修',exact:true}).click()
 // A textured phone-size image must also work after the original module copies
 // it to its private path and requests another compression pass.
 const noise=await resident.evaluate(()=>{
  const c=document.createElement('canvas');c.width=c.height=1280
  const ctx=c.getContext('2d'),data=ctx.createImageData(1280,1280)
  let state=1234567
  for(let i=0;i<data.data.length;i+=4){state=(state*1664525+1013904223)>>>0;data.data[i]=state&255;data.data[i+1]=(state>>>8)&255;data.data[i+2]=(state>>>16)&255;data.data[i+3]=255}
  ctx.putImageData(data,0,0);return c.toDataURL('image/png').split(',')[1]
 })
 fs.writeFileSync(path.join(output,'phone-photo.png'),Buffer.from(noise,'base64'))
 let repairPhoto=resident.waitForEvent('filechooser')
 await resident.getByRole('button',{name:/添加照片/}).click()
 await (await repairPhoto).setFiles(path.join(output,'phone-photo.png'))
 await resident.getByRole('button',{name:'移除照片',exact:true}).waitFor()
 const picks=resident.locator('.native-picker select')
 await picks.nth(0).selectOption('0')
 await resident.getByPlaceholder('例如 2 幢 1 单元三楼').fill('3幢2单元3楼')
 await resident.locator('.native-picker select').nth(1).selectOption('0')
 await resident.getByText(/3 \/ 3.*核对信息/).waitFor()
 await resident.getByRole('button',{name:'提交报修',exact:true}).click()
 await resident.getByText(/已提交/).first().waitFor()
 console.log('RESIDENT REPAIR PASS')
 const office=await pageFor('office'); const worker=await pageFor('worker');
 const testRoutes=[
 ['pages/me/index','我的'],['pages/neighbors/index','邻里'],['pages/notices/index','全部通知'],
 ['pages/map/index','设施地图'],['pages/activities/index','近期活动'],['pages/post/index','分享生活'],
 ['pages/aid/index?id='+aidId,'邻里互助'],['pages/aid/records/index','我参与的互助'],
 ['pages/repair-detail/index?id='+repairId,'报修详情'],['pages/form/index?kind=task','求助'],['pages/form/index?kind=profile','社区服务'],['pages/form/index?kind=event','社区服务'],
 ]
 for(const [route] of testRoutes){
  await resident.goto(base+'/#/'+route);await resident.reload();await resident.locator('#native-page > *').first().waitFor()
  await resident.waitForTimeout(150)
  const text=await resident.locator('#native-page').innerText()
  assert.ok(text.trim().length>0,route)
  if(/社区服务暂不可用|缺少页面模块|连接社区服务失败/.test(text))throw new Error(route+': '+text)
  console.log('PAGE',route,text.replace(/\s+/g,' ').slice(0,110))
 }
  for(const route of ['pages/moderation/index','pages/resident-invites/index','pages/form/index?kind=notice','pages/repairs/index']){
  await office.goto(base+'/#/'+route);await office.reload()
  await office.locator('#native-page > *').first().waitFor()
  await office.waitForTimeout(250)
  console.log('OFFICE',route,(await office.locator('#native-page').innerText()).replace(/\s+/g,' ').slice(0,140))
 }
 await resident.goto(base+'/#/pages/repair-detail/index?id='+repairId);await resident.reload()
 await resident.getByText('等待物业处理',{exact:true}).first().waitFor()
 await office.goto(base+'/#/pages/repair-detail/index?id='+repairId);await office.reload()
 await office.getByRole('button',{name:'选择维修人员',exact:true}).click()
 const workerList=office.locator('.office-worker-list')
 await workerList.getByRole('button',{name:/维修人员11/}).waitFor()
 assert.equal(await workerList.evaluate(e=>getComputedStyle(e).overflowY),'auto')
 assert.ok(await workerList.evaluate(e=>e.scrollHeight>e.clientHeight))
 await office.screenshot({path:path.join(output,'worker-sheet.png')})
 await office.getByRole('button',{name:/worker/}).click()
 await office.locator('#native-dialog').getByRole('button',{name:'确认派单',exact:true}).click()
 await worker.goto(base+'/#/pages/repair-detail/index?id='+repairId);await worker.reload()
 await worker.getByRole('button',{name:'开始维修',exact:true}).click()
 await worker.getByRole('button',{name:'填写维修结果',exact:true}).click()
 await worker.locator('textarea').fill('维修完成')
 await worker.getByRole('button',{name:'提交维修结果',exact:true}).click()
 await worker.getByText(/已提交/).first().waitFor()
 await resident.getByRole('button',{name:'确认完成',exact:true}).waitFor({timeout:32000})
 await resident.getByRole('button',{name:'确认完成',exact:true}).click()
 await resident.locator('#native-dialog').getByRole('button',{name:'确认',exact:true}).click()
 await resident.locator('.repair-thanks button').click()
 await resident.locator('.home-welcome').waitFor()
 console.log('LIVE REPAIR STATUS AND RETURN HOME PASS')
 console.log('THREE ROLE NATIVE REPAIR PASS')
 const second=client();await second('register',{login:'resident2',password,name:'另一位邻居',code:invite.code})
 const otherContext=await browser.newContext({viewport:{width:390,height:844}})
 const other=await otherContext.newPage()
 other.on('pageerror',e=>errors.push(e.message))
 await other.goto(base+'/login')
 await other.locator('#login [name=login]').fill('resident2')
 await other.locator('#login [name=password]').fill(password)
 await other.locator('#login button[type=submit]').click()
 await other.waitForURL(base+'/')
 await resident.goto(base+'/#/pages/post/index');await resident.reload()
 await resident.getByPlaceholder('分享你的小区生活').fill('网页发布的邻里动态')
fs.writeFileSync(path.join(output,'invalid.png'),'invalid image')
let invalidPhoto=resident.waitForEvent('filechooser')
await resident.getByRole('button',{name:/添加照片/}).click()
await (await invalidPhoto).setFiles(path.join(output,'invalid.png'))
await resident.getByRole('status').filter({hasText:'未能选图'}).waitFor()
assert.equal(await resident.getByRole('button',{name:/添加照片/}).isEnabled(),true)
const photoPicker=resident.waitForEvent('filechooser')
await resident.getByRole('button',{name:/添加照片/}).click()
await (await photoPicker).setFiles(path.join(output,'home.png'))
await resident.getByRole('button',{name:'移除照片',exact:true}).waitFor()
 await resident.getByRole('button',{name:'发布动态',exact:true}).click()
 await resident.getByText('网页发布的邻里动态',{exact:true}).waitFor().catch(async e=>{console.log('PUBLISH FAILURE',resident.url(),await resident.locator('body').innerText());throw e})
 await resident.locator('.post').filter({hasText:'网页发布的邻里动态'}).locator('img.inline-post-photo').waitFor()
console.log('POST PHOTO PUBLICATION PASS')
 await other.goto(base+'/#/pages/neighbors/index');await other.reload()
 const post=other.locator('.post').filter({hasText:'网页发布的邻里动态'})
 await other.evaluate(()=>{
  window.burstCount=0
  new MutationObserver(()=>{window.burstCount=Math.max(window.burstCount,document.querySelectorAll('.like-spark').length)})
   .observe(document.body,{subtree:true,childList:true})
 })
 await post.getByRole('button',{name:/点赞/}).click()
 await post.getByRole('button',{name:/点赞 1/}).waitFor()
 await other.waitForFunction(()=>window.burstCount===8)
 assert.equal(await post.locator('.like-count').innerText(),'1')
 assert.equal(await post.locator('.liked .post-heart svg').count(),1)
 await post.getByRole('button',{name:'评论',exact:true}).click()
 await other.locator('#native-tabs').waitFor({state:'hidden'})
 await other.getByRole('button',{name:'取消评论'}).click()
 await other.locator('#native-tabs').waitFor({state:'visible'})
 await post.getByRole('button',{name:'评论',exact:true}).click()
 await other.getByPlaceholder('写评论…').fill('网页评论')
 assert.equal(await other.locator('#native-tabs').isVisible(),false)
 assert.equal(await other.locator('.comment-bar').evaluate(el=>getComputedStyle(el).bottom),'0px')
 await other.getByRole('button',{name:'发送',exact:true}).click()
 await other.locator('#native-tabs').waitFor({state:'visible'})
 console.log('LIKE COMMENT PASS')
 await office.goto(base+'/#/pages/moderation/index');await office.reload()
 await office.getByRole('button',{name:'待审核',exact:true}).click()
 await office.getByText('网页评论',{exact:true}).waitFor()
 await office.getByRole('button',{name:'通过',exact:true}).click(); await office.locator('#native-dialog').getByRole('button',{name:'通过',exact:true}).click(); await office.getByText('暂无待审核内容').waitFor()
 console.log('MODERATION PASS')
 await other.goto(base+'/#/pages/activities/index');await other.reload()
 const activity=other.locator('.activity-row').filter({hasText:'周末羽毛球'})
 await activity.getByRole('button',{name:'报名',exact:true}).click()
 await activity.getByRole('button',{name:'取消报名',exact:true}).waitFor()
 await activity.getByRole('button',{name:'取消报名',exact:true}).click()
 await activity.getByRole('button',{name:'报名',exact:true}).waitFor()
 console.log('ACTIVITY RSVP CANCEL PASS')
 await other.goto(base+'/#/pages/aid/index?id='+aidId);await other.reload()
 await other.getByRole('button',{name:'我来帮忙',exact:true}).click()
 await other.locator('#native-dialog').getByRole('button',{name:'我来帮忙',exact:true}).click()
 await other.getByRole('button',{name:'已帮完',exact:true}).click()
 await other.locator('#native-dialog').getByRole('button',{name:'确认提交',exact:true}).click()
 await resident.goto(base+'/#/pages/aid/index?id='+aidId);await resident.reload()
 await resident.getByRole('button',{name:'确认完成',exact:true}).click()
 await resident.locator('#native-dialog').getByRole('button',{name:'确认完成',exact:true}).click()
 await resident.getByText('已完成',{exact:true}).first().waitFor()
 console.log('AID TAKE COMPLETE CONFIRM PASS')
 await resident.goto(base+'/#/pages/me/index');await resident.reload()
 const largeSwitch=resident.getByRole('checkbox',{name:'大字号'})
 await largeSwitch.uncheck()
 await resident.locator('.page:not(.large) .large-switch').waitFor()
 await largeSwitch.check()
 await resident.locator('.page.large').waitFor()
 assert.equal(await resident.locator('.large-switch').evaluate(e=>getComputedStyle(e,'::before').animationName),'jelly-knob')
  console.log('LARGE FONT PASS')
 await office.goto(base+'/#/pages/resident-invites/index');await office.reload()
 await office.getByRole('button',{name:'选择幢、单元和室号',exact:true}).click(); await office.locator('#native-dialog').getByRole('button',{name:'确定',exact:true}).click()
 await office.getByRole('button',{name:'生成居民邀请码',exact:true}).click()
 await office.getByRole('button',{name:'复制邀请码',exact:true}).waitFor()
 console.log('ORIGINAL ROOM PICKER INVITE PASS')
 // Exercise the real document control, including completion and reopening.
 await resident.goto(base+'/#/pages/notices/index');await resident.reload()
 const documentButton=resident.getByRole('button',{name:/通知.docx/})
 await documentButton.click()
 await resident.locator('#native-dialog[open]').getByText('3幢检修通知',{exact:true}).waitFor()
 await resident.locator('#native-dialog').getByRole('button',{name:'关闭',exact:true}).click()
 assert.equal(await documentButton.isEnabled(),true)
 await documentButton.click()
 await resident.locator('#native-dialog[open]').waitFor()
 await resident.keyboard.press('Escape')
 console.log('DOCX READER CLOSE REOPEN PASS')
 await resident.getByRole('button',{name:/通知.pdf/}).click()
 await resident.locator('#native-dialog[open]').getByText('通知内容',{exact:true}).waitFor()
 const pdfUrl=await resident.locator('#native-dialog a').getAttribute('href')
 assert.equal((await fetch(base+pdfUrl)).status,200)
 assert.equal((await fetch(base+pdfUrl+'&view=text').then(r=>r.json())).text,'通知内容')
 await resident.screenshot({path:path.join(output,'pdf-reader.png')})
 await resident.locator('#native-dialog').getByRole('button',{name:'关闭',exact:true}).click()
 assert.equal(await resident.getByRole('button',{name:/通知.pdf/}).isEnabled(),true)
 console.log('PDF READER AND SIGNED TEXT FALLBACK PASS')

 // Empty and long reason text must remain usable inside a narrow dialog.
 await other.goto(base+'/#/pages/neighbors/index');await other.reload()
 await other.locator('.post').filter({hasText:'网页发布的邻里动态'}).evaluate(post=>{if(!post.querySelector('details').open)post.querySelector('summary').click()})
 await other.locator('.post').filter({hasText:'网页发布的邻里动态'}).getByRole('button',{name:'举报',exact:true}).click()
 await other.locator('#native-dialog').getByRole('button',{name:'提交',exact:true}).click()
 await other.getByRole('status').filter({hasText:'请填写原因'}).waitFor()
 await other.locator('.post').filter({hasText:'网页发布的邻里动态'}).evaluate(post=>{if(!post.querySelector('details').open)post.querySelector('summary').click()})
 await other.locator('.post').filter({hasText:'网页发布的邻里动态'}).getByRole('button',{name:'举报',exact:true}).click()
 await other.setViewportSize({width:320,height:720})
 await other.locator('#native-dialog textarea').fill('排版检查，'.repeat(25))
 const dialogBox=await other.locator('#native-dialog').boundingBox()
 assert.ok(dialogBox.x>=0 && dialogBox.x+dialogBox.width<=321)
 const reasonBox=await other.locator('#native-dialog textarea').boundingBox()
 assert.ok(reasonBox.width>180 && reasonBox.height>=110)
 await other.screenshot({path:path.join(output,'reason-dialog-320.png')})
 await other.locator('#native-dialog').getByRole('button',{name:'提交',exact:true}).click()
 await other.getByRole('status').filter({hasText:'已提交给物业'}).waitFor()
 console.log('REASON VALIDATION WRAPPING REPORT PASS')

 // Profile changes keep the bound house and respect the original max length.
 await resident.goto(base+'/#/pages/form/index?kind=profile');await resident.reload()
 await resident.getByRole('textbox',{name:'昵称，必填',exact:true}).fill('住户新昵称')
 await resident.getByRole('textbox',{name:'联系电话，选填',exact:true}).fill('13800000000')
 await resident.getByRole('button',{name:'保存',exact:true}).click()
 await resident.getByRole('status').filter({hasText:'已保存'}).waitFor()
 let profile=await call('resident','session')
 assert.equal(profile.name,'住户新昵称');assert.equal(profile.address,'3幢2单元301室')
 await resident.goto(base+'/#/pages/form/index?kind=profile');await resident.reload()
 await resident.getByRole('textbox',{name:'联系电话，选填',exact:true}).fill('')
 await resident.getByRole('button',{name:'保存',exact:true}).click()
 await resident.getByRole('status').filter({hasText:'已保存'}).waitFor()
 assert.equal((await call('resident','session')).phone,null)
 console.log('PROFILE UPDATE PHONE CLEAR HOUSE RETAINED PASS')

 await resident.goto(base+'/#/pages/form/index?kind=event');await resident.reload()
 await resident.getByRole('button',{name:'羽毛球',exact:true}).click()
 await resident.getByPlaceholder('请输入活动名称').fill('浏览器发起的活动')
 await resident.locator('.native-picker select').selectOption('0')
 assert.equal(await resident.locator('input[type=date]').inputValue(),'')
 assert.equal(await resident.locator('input[type=time]').inputValue(),'')
 await resident.locator('input[type=date]').fill('2027-01-12')
 await resident.locator('input[type=time]').fill('09:00')
 await resident.getByRole('textbox',{name:'总名额，含发起人，必填',exact:true}).fill('4')
 await resident.getByRole('button',{name:'发起活动',exact:true}).click()
 await resident.getByRole('status').filter({hasText:/已发起|已提交/}).waitFor()
 console.log('NATIVE EVENT CREATION PASS')

 await office.goto(base+'/#/pages/form/index?kind=notice');await office.reload()
 await office.getByRole('button',{name:'日常通知',exact:true}).click()
 await office.getByPlaceholder('请输入通知标题').fill('网页完整通知检查')
 await office.getByPlaceholder('输入或粘贴通知正文').fill('通过浏览器上传通知文档并发布。')
 fs.writeFileSync(path.join(output,'网页通知.docx'),generators.wordDocument('浏览器上传的通知正文'))
 const noticeChooser=office.waitForEvent('filechooser')
 await office.getByRole('button',{name:'添加文档',exact:true}).click()
 await (await noticeChooser).setFiles(path.join(output,'网页通知.docx'))
 await office.getByRole('button',{name:'移除',exact:true}).waitFor()
 await office.getByRole('button',{name:'发布通知',exact:true}).click()
 await office.getByRole('status').filter({hasText:/已发布|已提交/}).waitFor()
 await resident.goto(base+'/#/pages/notices/index');await resident.reload()
 await resident.getByText('网页完整通知检查',{exact:true}).waitFor()
 await resident.getByRole('button',{name:/网页通知.docx/}).click()
 await resident.locator('#native-dialog[open]').getByText('浏览器上传的通知正文',{exact:true}).waitFor()
 await resident.locator('#native-dialog').getByRole('button',{name:'关闭',exact:true}).click()
 console.log('NATIVE NOTICE FILE UPLOAD PUBLISH READ PASS')

 await resident.goto(base+'/#/pages/me/index');await resident.reload()
 await resident.getByRole('button',{name:/用户隐私保护指引/}).click()
 await resident.locator('#native-dialog[open]').getByText('用户隐私保护指引',{exact:true}).waitFor()
 await resident.locator('#native-dialog').getByRole('button',{name:'知道了',exact:true}).click()
 console.log('PRIVACY GUIDE OPEN CLOSE PASS')
 await resident.getByRole('button',{name:/已加入的小组/}).click()
 await resident.locator('#native-title').filter({hasText:'已加入的小组'}).waitFor()
 assert.match(resident.url(),/view=mine/)
 await resident.goBack()
 await resident.locator('#native-title').filter({hasText:'我的'}).waitFor()
 await resident.goForward()
 await resident.locator('#native-title').filter({hasText:'已加入的小组'}).waitFor()
 await resident.locator('#native-back').click()
 await resident.locator('#native-title').filter({hasText:'我的'}).waitFor()
 console.log('BROWSER AND HEADER BACK FORWARD QUERY PRESERVATION PASS')

 await resident.setViewportSize({width:1280,height:900})
 await resident.goto(base+'/#/pages/home/index');await resident.reload()
 await resident.locator('.welcome-title').filter({hasText:'钱塘滨和花园'}).waitFor()
 const residentDesktop=await resident.locator('#native-page').boundingBox()
 const residentHeader=await resident.locator('.native-header').boundingBox()
 assert.equal(residentDesktop.width,500);assert.equal(residentHeader.width,500)
 await resident.screenshot({path:path.join(output,'resident-desktop.png'),fullPage:true})
 await office.setViewportSize({width:1280,height:900})
 await office.goto(base+'/workbench')
 await office.locator('#workspace:not([hidden])').waitFor()
 await office.locator('#orders li').first().waitFor()
 await office.screenshot({path:path.join(output,'office-workbench.png'),fullPage:true})
 console.log('DESKTOP RESIDENT AND OFFICE WORKBENCH PASS')

 const audit=[]
 async function inspect(target,route,width,large,role){
  await target.setViewportSize({width,height:844})
  await target.evaluate(large=>localStorage.setItem('binhe.garden.formal.large',JSON.stringify(large)),large)
  await target.goto(base+'/#/'+route);await target.reload()
  await target.locator('#native-page > .page').waitFor()
  await target.waitForFunction(()=>!document.querySelector('#native-page')?.innerText.match(/正在加载|正在连接社区服务/))
  const metrics=await target.evaluate(()=>({
   width:innerWidth,scroll:document.documentElement.scrollWidth,
   bodyText:document.querySelector('#native-page').innerText,
   font:parseFloat(getComputedStyle(document.querySelector('#native-page > .page')).fontSize),
   padding:parseFloat(getComputedStyle(document.querySelector('#native-page > .page')).paddingLeft),
   offscreen:[...document.querySelectorAll('#native-page button,#native-page input,#native-page textarea,#native-page .native-picker')].filter(e=>{
    const r=e.getBoundingClientRect();return r.width && (r.left<-.5||r.right>innerWidth+.5)
   }).map(e=>({tag:e.tagName,class:e.className,text:e.textContent.slice(0,30)})),
  }))
  audit.push({role,route,width,large,...metrics})
  assert.ok(metrics.scroll<=width+1,JSON.stringify(audit.at(-1)))
  assert.deepEqual(metrics.offscreen,[],JSON.stringify(audit.at(-1)))
  assert.ok(metrics.font>=(large?width*34/750-.1:width*29/750-.1))
  const docks=await target.locator('#native-page .fixed').evaluateAll(elements=>elements.map(e=>({
   width:e.getBoundingClientRect().width,left:e.getBoundingClientRect().left,
   pageWidth:document.querySelector('#native-page').getBoundingClientRect().width,
   pageLeft:document.querySelector('#native-page').getBoundingClientRect().left,
  })))
  for(const dock of docks){assert.ok(Math.abs(dock.width-dock.pageWidth)<1);assert.ok(Math.abs(dock.left-dock.pageLeft)<1)}
  const name=role+'-'+route.replace(/[^a-z0-9]/gi,'_')+'-'+width+'-'+large
  await target.screenshot({path:path.join(output,name+'.png'),fullPage:true})
 }
 const residentRoutes=['pages/home/index','pages/me/index','pages/neighbors/index','pages/notices/index',
  'pages/repairs/index','pages/repair-detail/index?id='+repairId,'pages/activities/index','pages/activities/index?view=mine',
  'pages/activities/index?view=groups','pages/activities/index?view=registered','pages/post/index','pages/aid/index?id='+aidId,
  'pages/aid/records/index','pages/form/index?kind=repair','pages/form/index?kind=event','pages/form/index?kind=task','pages/form/index?kind=profile']
 for(const width of [320,390,500])for(const large of [false,true]){
  for(const route of residentRoutes) await inspect(resident,route,width,large,'resident')
  for(const route of ['pages/moderation/index','pages/resident-invites/index','pages/form/index?kind=notice','pages/repairs/index'])await inspect(office,route,width,large,'office')
 }
 fs.writeFileSync(path.join(output,'audit.json'),JSON.stringify(audit,null,2))
 console.log('LAYOUT AUDIT PASS',audit.length,'page-size-font combinations',output)
 console.log('ERRORS',errors);assert.equal(errors.length,0)
 }finally{await browser?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1})









