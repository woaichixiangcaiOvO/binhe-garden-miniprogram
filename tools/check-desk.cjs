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
 browser=await chromium.launch({channel:'msedge'})
 async function page(role,width=1440){
  const p=await browser.newPage({viewport:{width,height:920}})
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
 const o=await page('office')
 await o.selectOption('#detail select',{index:1})
 await snap(o,'office')
 await o.click('#detail button[type=submit]')
 await o.waitForSelector('#orders .assigned')
 const w=await page('worker')
 await w.click('.board button')
 await w.getByText('开始维修',{exact:true}).click()
 await w.fill('#detail textarea','灯已更换')
 await snap(w,'worker')
 await w.click('#detail button[type=submit]')
 await w.waitForSelector('#orders .repaired')
 await r.reload()
 await r.getByText('确认完成',{exact:true}).click()
 await r.waitForSelector('#orders .closed')
 await snap(await page('resident',390),'phone')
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
 await c.getByText('个人中心',{exact:true}).click()
 await c.waitForSelector('#native-page view')
 await c.getByText('返回工作台',{exact:false}).click()
 await c.waitForSelector('.river')
 console.log('CLASSROOM PASS')
 }finally{await browser?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1})
