// Run from the project root with the same Edge environment as check-desk.cjs.
const {chromium}=require(process.env.BINHE_PLAYWRIGHT_PATH || 'playwright')
const {once}=require('node:events')
const {spawn}=require('node:child_process')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const base='http://127.0.0.1:43229'
const child=spawn(process.execPath,['web/server.cjs'],{env:{...process.env,PORT:'43229',BINHE_WEB_DATA:'memory://',BINHE_ADMIN_LOGIN:'admin',BINHE_ADMIN_PASSWORD:randomUUID()},stdio:['ignore','pipe','inherit']})
const failures=[]
;(async()=>{
 let browser
 try{
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('startup failed')})])
  browser=await chromium.launch({channel:'msedge'})
  const p=await browser.newPage({viewport:{width:1366,height:820}})
  p.setDefaultTimeout(5000)
  p.on('pageerror',err=>failures.push(err.message))
  await p.goto(base+'/login')
  const panel=p.frameLocator('#desk-content')
  const user=await p.request.post(base+'/api/classroom',{data:{role:'resident',login:'testtabs',password:'LocalTest123456',confirm:'LocalTest123456'}})
  assert.equal(user.status(),200)
  const post=await p.request.post(base+'/api/community',{data:{action:'postPublish',data:{body:'Local layout test',requestId:randomUUID()}}})
  assert.equal((await post.json()).ok,true)
  for(const role of ['resident','office','worker']){
   if(role!=='resident')assert.equal((await p.request.post(base+'/api/experience-role',{data:{role}})).status(),200)
   await p.goto(base+'/workbench')
   await p.waitForSelector('body[data-role='+role+'] .river')
    for(const large of [false,true]){
    await p.evaluate(v=>localStorage.setItem('binhe.garden.formal.large',JSON.stringify(v)),large)
    async function route(name){
     await p.goto(base+'/workbench#/pages/'+name.replace('?','/index?')+(name.includes('?')?'':'/index'))
     await panel.locator('#native-page[data-route="'+name.split('?')[0]+'"] .page').waitFor()
    }
    const pages={resident:['form?kind=event','form?kind=profile','form?kind=task','post','me','neighbors','activities','repairs','map','notices'],office:['form?kind=notice','moderation','me','repairs','notices'],worker:['repairs','me','notices']}
    for(const name of pages[role]){
      await route(name)
      if(name==='neighbors'){
        await panel.getByRole('button',{name:'评论',exact:true}).first().click()
        await panel.locator('.comment-input').fill('Test')
        await panel.locator('.comment-send:enabled').waitFor()
      }
      const form=name.startsWith('form?')||name==='post'
      if(form)await panel.locator('.fixed .btn').waitFor()
      if(name.startsWith('form?')){
        assert.equal(await p.locator('#header-title').innerText(),await panel.locator('#native-title').textContent())
      }
      assert.equal(await p.locator('.rail .db[aria-current=true]').count(),1,name)
      if(name==='me'||name==='post'){
        await p.setViewportSize({width:900,height:510})
        if(name==='me')await panel.locator('.menu-row').filter({hasText:'用户隐私保护指引'}).click()
        else await panel.locator('#native-refresh').click()
        const dialog=panel.locator('#native-dialog[open]')
        await dialog.waitFor()
        await dialog.evaluate(d=>Promise.all(d.getAnimations().map(a=>a.finished)))
        assert.ok(await dialog.evaluate(d=>{
          const r=d.getBoundingClientRect()
          return r.top>=12&&r.bottom<=innerHeight-12&&d.scrollWidth<=d.clientWidth
        }))
        await dialog.locator('button').last().click()
        await dialog.waitFor({state:'hidden'})
        if(name==='me'&&role==='resident'){
          await panel.locator('.profile-link').click()
          await panel.locator('[data-route=form] .fixed').waitFor()
          assert.equal(await p.title(),'编辑资料')
          await panel.locator('#native-back').click()
          await panel.locator('[data-route=me] .profile-link').waitFor()
          assert.equal(await p.title(),'个人中心')
          await panel.locator('.profile-link').click()
          await panel.locator('[data-route=form] .fixed').waitFor()
          await p.reload()
          await panel.locator('[data-route=form] .fixed').waitFor()
          assert.equal(await p.title(),'编辑资料')
          assert.equal(await p.locator('.rail .db[aria-current=true]').innerText(),'个人中心')
          await route('me')
        }
      }
      for(const width of [1366,900,480]){
        await p.setViewportSize({width,height:690})
        const report=await panel.locator('#native-page').evaluate(async el=>{
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
          const bad=[]
          const bar=el.querySelector('.comment-bar')
          if(bar&&bar.scrollWidth>bar.clientWidth)bad.push('comment overflow')
          if(el.querySelector('.fixed')&&getComputedStyle(el.querySelector('.fixed')).position==='fixed')bad.push('floating action')
          const submit=el.querySelector('.fixed .btn')
          if(submit&&el.matches('[data-route=form],[data-route=post]')){
            const top=submit.getBoundingClientRect().top
            if([...el.querySelectorAll('input,textarea,.photo-grid,.field-control')].some(c=>c.getBoundingClientRect().bottom>top))bad.push('overlap')
          }
          for(const c of el.querySelectorAll('input,textarea,button,select,.fixed,.field-control')){
            const r=c.getBoundingClientRect()
            if(!r.width)continue
            if(r.left<0||r.right>document.documentElement.clientWidth+1||c.scrollWidth>c.clientWidth+2||r.height<30)bad.push([c.className,Math.round(r.width),Math.round(r.height),c.scrollWidth])
          }
          return bad
        })
        if(report.length)failures.push({role,name,width,large,report})
        if(process.env.CONTROL_IMAGES&&!large&&width===1366)await p.screenshot({path:require('os').tmpdir()+'/desk-'+name.split('=').pop()+'.png'})
      }
    }
   }
  }
  assert.deepEqual(failures,[])
  console.log('PASS desktop controls')
 }finally{await browser?.close();child.kill()}
})().catch(e=>{console.error(e);process.exitCode=1})
