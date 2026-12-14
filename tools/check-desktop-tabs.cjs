// Run from the project root with the same Edge environment as check-desk.cjs.
const {chromium}=require(process.env.BINHE_PLAYWRIGHT_PATH || 'playwright')
const fs=require('node:fs')
const path=require('node:path')
const {once}=require('node:events')
const {spawn}=require('node:child_process')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const report=process.env.TAB_REPORT || 'audit'
const output=path.join(require('node:os').tmpdir(),'binhe-tabs-'+report)
fs.mkdirSync(output,{recursive:true})
const base='http://127.0.0.1:43222'
const child=spawn(process.execPath,['web/server.cjs'],{env:{...process.env,PORT:'43222',BINHE_WEB_DATA:'memory://',BINHE_ADMIN_LOGIN:'admin',BINHE_ADMIN_PASSWORD:randomUUID()},stdio:['ignore','pipe','inherit']})
const failures=[]
async function check(p,bar,label,count,large=false){
 await bar.waitFor()
 const buttons=bar.locator('button')
 await buttons.nth(count-1).waitFor()
 const records=[]
 for(const width of [1366,1024,900,768,390,320]){
  await p.setViewportSize({width,height:820})
  await bar.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const result=await bar.evaluate(el=>{
   const list=[...el.querySelectorAll('button')]
   const boxes=list.map(b=>b.getBoundingClientRect())
   const rect=el.getBoundingClientRect()
   const wrap=list.some(b=>{
    const range=document.createRange()
    const text=[...b.childNodes].find(n=>n.nodeType===3&&n.textContent.trim())
    if(!text)return false
    range.selectNodeContents(text)
    const t=range.getBoundingClientRect(),r=b.getBoundingClientRect()
    return range.getClientRects().length>1||t.left<r.left-1||t.right>r.right+1
   })
   const widths=boxes.map(b=>b.width)
   return {width:Math.round(rect.width),height:Math.round(rect.height),rows:new Set(boxes.map(b=>Math.round(b.y))).size,
     wrap,unequal:Math.max(...widths)-Math.min(...widths)>2,
     outside:boxes.some(b=>b.left<rect.left-1||b.right>rect.right+1||b.bottom>rect.bottom+1)||rect.left<0||rect.right>innerWidth+1,
     radius:getComputedStyle(el).borderRadius,labels:list.map(b=>b.innerText.trim())}
  })
  records.push([width,result])
  if(result.wrap||result.rows!==1||result.outside||result.unequal||result.labels.length!==count) failures.push(label+':'+width+':'+JSON.stringify(result))
  if(width===1366||width===320)await bar.screenshot({path:path.join(output,label+'-'+width+'.png')})
 }
 console.log(label,records[0][1].labels.join('/'),records.map(([w,r])=>r.width+'x'+r.height).join(' '),records[0][1].radius)
 await p.setViewportSize({width:1024,height:820})
 for(let i=count-1;i>=0;i--){
  await buttons.nth(i).click()
  await bar.locator('button:is([aria-pressed=true],.active,.chosen,.selected)').nth(0).waitFor()
  const on=buttons.nth(i)
  await on.evaluate(b=>Promise.all([...b.getAnimations({subtree:true})].filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))))
  const ok=await on.evaluate(b=>{
   const s=b.querySelector('.selection-capsule')
   const rect=b.getBoundingClientRect()
   return b.matches('[aria-pressed=true],.active,.chosen,.selected')&&(!s||Math.abs(s.getBoundingClientRect().left-rect.left)<2&&Math.abs(s.getBoundingClientRect().width-rect.width)<2)
  })
  if(!ok)failures.push(label+' selection '+i)
 }
}
;(async()=>{
 let browser
 try{
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('startup failed')})])
  browser=await chromium.launch({channel:'msedge'})
  const p=await browser.newPage({viewport:{width:1366,height:820}})
  p.setDefaultTimeout(5000)
  p.on('pageerror',err=>failures.push(err.message))
  await p.goto(base+'/login')
  await check(p,p.locator('#auth-tabs'),'login',2)
  const panel=p.frameLocator('#desk-content')
  const user=await p.request.post(base+'/api/classroom',{data:{role:'resident',login:'testtabs',password:'LocalTest123456',confirm:'LocalTest123456'}})
  assert.equal(user.status(),200)
  for(const role of ['resident','office','worker']){
   if(role!=='resident')assert.equal((await p.request.post(base+'/api/experience-role',{data:{role}})).status(),200)
   await p.goto(base+'/workbench')
   await p.waitForSelector('body[data-role='+role+'] .river')
   await check(p,p.locator('#office-filters'),role+'-orders',role==='worker'?2:6)
   for(const large of [false,true]){
    await p.evaluate(v=>localStorage.setItem('binhe.garden.formal.large',JSON.stringify(v)),large)
    async function route(name){
     await p.goto(base+'/workbench#/pages/'+name.replace('?','/index?')+(name.includes('?')?'':'/index'))
     await panel.locator('#native-page[data-route="'+name.split('?')[0]+'"] .page').waitFor()
    }
    const mark=role+(large?'-large':'')
    if(role==='resident'){
     await route('neighbors')
     await check(p,panel.locator('.neighbor-tabs'),mark+'-neighbors',3,large)
     await panel.locator('.neighbor-tab[data-tab=aid]').click()
     await check(p,panel.locator('.aid-filters'),mark+'-aid',2,large)
     await route('activities')
     await check(p,panel.locator('.activity-filters'),mark+'-activities',4,large)
     await route('form?kind=event')
     await check(p,panel.locator('.event-groups'),mark+'-event',3,large)
    }else{
     await route('repairs')
     await check(p,panel.locator(role==='office'?'.office-repair-tabs':'.repair-filters'),mark+'-repairs',role==='office'?2:3,large)
     if(role==='office'){
      await route('moderation')
      await check(p,panel.locator('.segmented'),mark+'-moderation',3,large)
     }
    }
   }
  }
  console.log('failures',failures.length)
  console.log(failures.join('\n'))
  assert.equal(failures.length,0)
 }finally{await browser?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1})
