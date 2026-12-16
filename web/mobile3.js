/* Phone-only views. Keep native Page handlers for transactions, uploads and permission checks. */
const mobileScreens = (() => {
  let account
  const q=(sel,root=pageRoot)=>root.querySelector(sel)
  const all=(sel,root=pageRoot)=>Array.from(root.querySelectorAll(sel))
  const text=(el,value)=>{if(el)el.textContent=value}
  const button=(name,cls,run)=>Object.assign(makeButton(name,run),{className:cls})
  const go=path=>()=>visit('/pages/'+path)
  const photo=(url,cls)=>Object.assign(document.createElement('img'),{alt:'',src:url,className:cls})
  const avatar=()=>photo('/assets/binbin-avatar.jpg','v-avatar')
  const title=name=>{page.title=name;text(document.getElementById('native-title'),name)}
  function start(user,source){
    account=user
    const home='pages/home/index', inbox='pages/messages/index'
    source.pages[inbox]={...source.pages[home],config:{navigationBarTitleText:'消息提醒'}}
    source.modules[inbox+'.js']=source.modules[home+'.js']
  }
  function section(label,href,link='查看全部 ›'){
    const h=note(label,'v-section')
    if(href)h.append(button(link,'v-link',go(href)))
    return h
  }
  function inbox(d,owner,root){
    root.replaceChildren()
    root.className='page inbox'+(d.large?' large':'')
    title('消息提醒')
    if(d.error){root.append(button('加载失败，点击重试','btn btn-outline',()=>owner.onShow()));return}
    if(!d.messages.length){root.append(note(d.loading?'正在加载消息…':'暂时没有新消息','empty bird-empty'));return}
    let last=''
    for(const item of d.messages){
      const day=item.time?.split(' ')[0]||'社区消息'
      if(day!==last){root.append(section(day));last=day}
      const row=button('','v-message',()=>owner.openMessage({currentTarget:{dataset:{key:item.key}}}))
      const copy=note(item.title,'grow strong')
      copy.append(note(item.excerpt||item.reason||'查看消息详情','small muted'))
      row.append(photo(item.aidId?'/assets/service-help.png':'/assets/service-notices.png','v-icon'),copy,note(item.time?.split(' ').pop()||'','small muted'))
      row.classList.toggle('unread',!!item.unread)
      root.append(row)
    }
  }
  function home(owner,role,root){
    const d=owner.data, banner=q('.home-welcome')
    if(!banner)return
    text(q('.welcome-title'),({office:'物业工作台',worker:'维修工作台'})[role]||'钱塘滨和花园')
    const hello=q('.welcome-place')
    if(hello)hello.textContent=role==='resident'?hello.textContent.split(' · ')[0]+'，'+account.name:''
    const services=q('.service-grid'), notice=q('.notice-hero'), messages=q('.home-messages')
    const caption=services?.previousElementSibling
    if(caption?.textContent.trim()==='常用服务')caption.classList.add('v-sr')
    const names={resident:['报修','互助','通知','设施'],office:['受理派单','内容审核','发布通知','设施查询']}
    all('.service').forEach((el,i)=>{
      const label=q('.service-label',el)
      if(label && names[role]?.[i]){el.setAttribute('aria-label',label.textContent);text(label,names[role][i])}
    })
    if(role==='office'&&services&&q('.service.aid'))services.insertBefore(q('.service.notices'),q('.service.aid'))
    if(messages){
      const link=button('消息提醒'+(d.hasUnread?' •':''),'v-inbox-link',go('messages/index'))
      messages.replaceWith(link)
      banner.append(link)
    }
    if(role==='resident'){
      if(services&&notice)services.after(section('社区通知','notices/index'),notice)
      const current=q('.current-order .grow')
      if(current&&d.current?.body){
        const line=note(current.textContent,'small muted')
        text(current,d.current.body);current.append(line)
      }
    }else if(role==='worker'||role==='office'){
      const host=note('','v-orders')
      const counts=q('.work-count')
      if(role==='worker')counts?.before(section('我的任务'))
      ;(role==='office'&&services?services:counts)?.after(host)
      const old=q('.current-order')
      if(old?.previousElementSibling?.matches('.home-section'))old.previousElementSibling.remove()
      old?.remove()
      if(notice)host.after(notice)
      if(role==='worker'&&services)host.after(services)
      work(owner,role)
    }
  }
  function work(owner,role){
    const host=q('.v-orders')
    if(!host||!owner.totals||owner!==page)return
    const worker=role==='worker'
    const items=owner.totals.filter(t=>worker?['assigned','working'].includes(t.state):t.state==='waiting')
    host.replaceChildren(section(worker?'当前任务':'待处理工单','repairs/index'))
    if(!items.length)host.append(note(worker?'暂无待开始或维修中的任务':'暂无待受理工单','v-quiet'))
    for(const item of items.slice(0,3)){
      const row=button('','v-order',go('repair-detail/index?id='+item.id))
      const copy=note(item.body||'公共设施报修','grow strong')
      copy.append(note(item.place,'small muted'),note(item.steps?.[0]?.time||'','small muted'))
      row.append(item.photos?.[0]?photo(item.photos[0],'v-thumbnail'):photo('/assets/service-repair.png','v-icon'),copy,note(item.label||({assigned:'待开始',working:'维修中',waiting:'待受理'})[item.state],'badge '+item.state))
      if(worker)row.append(note(item.state==='working'?'填写维修结果':'查看并开始维修','v-open'))
      host.append(row)
    }
  }
  function profile(role,root){
    const area=q('.me-links'), selector=q('.class-switch'), settings=all('.me-links').at(-1)
    if(!area)return
    if(selector&&settings)settings.append(selector)
    function menu(label,path,icon){
      const b=button('','menu-row',go(path))
      b.append(photo('/assets/service-'+icon+'.png','v-menu-icon'),note(label,'grow'),note('›','arrow'))
      area.append(b)
    }
    if(role==='worker'){
      menu('任务记录','repairs/index?filter=closed','repair')
      menu('社区通知','notices/index','notices')
      menu('设施查询','map/index','map')
      text(q('[data-name=repairs] .grow'),'维修任务')
    }
    const logout=button('退出登录','v-logout',()=>dialog({title:'退出登录？',content:'退出后需要重新登录。',confirmText:'退出登录',success:async({confirm})=>{
      if(!confirm)return
      try{const r=await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
        if(r.ok){location.href='/login';return}}catch{}
      toast('退出失败，请稍后重试')
    }}))
    root.append(logout)
  }
  function orders(owner,role,root){
    const d=owner.data
    if(d.loading||d.error||!d.role||d.role==='guest')return
    title(({resident:'我的报修',worker:'维修任务',office:'受理与派单'})[role])
    const resident=role==='resident', office=role==='office'
    const filters=resident?{all:'全部',active:'处理中',repaired:'待确认',closed:'已完成'}:
      office?{waiting:'待受理',assigned:'已派单',working:'维修中',repaired:'待确认',closed:'已结束'}:
      {assigned:'待开始',working:'维修中',repaired:'待确认',closed:'已完成'}
    const key=owner.vFilter||d.filter||Object.keys(filters)[0]
    const nav=note('','v-filters')
    for(const [id,name] of Object.entries(filters)){
      const b=button(name,'v-filter',()=>{owner.vFilter=id;queueRender()})
      b.setAttribute('aria-pressed',String(key===id));nav.append(b)
    }
    const rows=note('','v-repairs')
    const items=(owner.orders||d.orders||[]).filter(t=>key==='all'||(key==='active'?!['repaired','closed'].includes(t.state):t.state===key))
    for(const t of items){
      const b=button('','v-order',go('repair-detail/index?id='+t.id))
      const copy=note(t.body||'公共设施故障','grow strong')
      copy.append(note(t.place,'small muted'))
      if(!resident)copy.append(note(t.steps?.[0]?.time||'','small muted'))
      b.append(resident?photo('/assets/service-repair.png','v-icon'):avatar(),copy,note(t.label,'badge '+t.state))
      if(role==='worker'){
        if(t.photos?.length)b.append(photo(t.photos[0],'v-wide'))
        b.append(note('查看任务 ›','v-task-action'))
      }
      rows.append(b)
    }
    if(!items.length)rows.append(note('暂无'+(resident?'报修记录':'相关工单'),'empty bird-empty'))
    const action=resident?(q('.fixed')||note('','fixed')):null
    if(action&&!q('button',action))action.append(button('提交报修','btn btn-main',()=>owner.start()))
    root.replaceChildren(nav,rows)
    if(action){const b=q('button',action);b.setAttribute('aria-label','我要报修');text(b,'提交报修');root.append(action)}
  }
  function repair(owner){
    const d=owner.data
    if(!d.order)return
    if(d.canConfirm)title('确认维修结果')
    const status=q('.resident-status'), detail=q('.resident-detail-section')
    if(status&&detail){
      const wrap=note('','v-detail')
      status.before(wrap)
      status.prepend(avatar())
      wrap.append(status,detail)
      const heading=q('.h2',detail)
      if(heading?.textContent==='报修信息')heading.remove()
      if(d.order.state==='working')text(q('.h1',status),'维修人员正在处理')
      if(d.canConfirm&&q('.resident-result')){
        const result=note('维修说明','v-result')
        result.append(q('.resident-result'));wrap.after(result)
      }
    }
    for(const link of all('.resident-photo-link,.office-photo-button')){
      const url=link.dataset.src
      if(url&&!q('img',link))link.prepend(photo(url,'v-wide'))
    }
    const sheet=q('.office-worker-sheet')
    if(sheet){
      const choose=button('确认派单','btn btn-main v-dispatch',()=>owner.chooseWorker({currentTarget:{dataset:{id:owner.selectedWorker}}}))
      choose.disabled=true
      for(const row of all('.sheet-row',sheet)){
        row.prepend(note('','v-worker'))
        row.addEventListener('click',event=>{
          event.stopImmediatePropagation()
          owner.selectedWorker=row.dataset.id
          for(const r of all('.sheet-row',sheet))r.setAttribute('aria-pressed',String(r===row))
          choose.disabled=false
        },true)
      }
      sheet.append(choose)
    }
  }
  function form(d,root){
    root.dataset.kind=d.kind
    if(d.kind==='profile'){
      const member=q('.member-fields')
      if(member){member.before(avatar());const address=q('.profile-address');if(address)member.append(address)}
    }
    if(d.kind==='result'&&d.order){
      q('.order-note')?.remove()
      const lead=note('','v-order'),copy=note(d.order.body,'grow strong')
      copy.append(note(d.order.place,'small muted'));lead.append(avatar(),copy);root.prepend(lead)
    }
    if(d.kind==='repair'){
      all('.repair-fields .phone-section').forEach(el=>el.remove())
      const fields=all('.repair-fields .field').filter(f=>q('.repair-picker,input[data-key]',f))
      if(fields.length){
        const group=note('','v-form-group')
        fields[0].before(group);group.append(...fields)
      }
    }
    for(const el of all('.field input[maxlength],.field textarea[maxlength],.publish-text')){
      if(!el.matches('[data-key=title],[data-key=body],.publish-text'))continue
      const count=note('','v-count')
      const update=()=>text(count,el.value.length+' / '+el.maxLength)
      update();el.addEventListener('input',update)
      ;(el.closest('.field')?.querySelector('.field-label')||q('.publish-photos'))?.append(count)
    }
  }
  function render(owner,role){
    const root=q('.page'),d=owner.data
    if(!root)return
    const path=owner.route.split('/')[1]
    document.body.dataset.screen=path
    if(path==='form'&&d.kind==='repair')title('提交报修')
    if(path==='form'&&d.kind==='task')title('发布求助')
    if(path==='post')title('发布动态')
    if(owner.route==='pages/aid/records/index')title('我的互助')
    if(path==='repair-detail'&&role==='resident')title('报修详情')
    if(path==='messages')inbox(d,owner,root)
    if(path==='home')home(owner,role,root)
    if(path==='me')profile(role,root)
    if(path==='repairs')orders(owner,role,root)
    if(path==='repair-detail')repair(owner)
    if(path==='form'||path==='post')form(d,root)
    if(path==='post'&&q('.publish-hero')){
      const author=note(account.name,'v-author')
      author.prepend(avatar());q('.publish-hero').replaceWith(author)
    }
    if(path==='neighbors')neighbors(owner,d)
    if(path==='aid')aid(d)
    if(path==='resident-invites'&&d.invite)q('.card:has(.h1)')?.classList.add('v-issued')
    if(path==='notices')for(const el of all('.regular-notice,.important-notice')){
      const head=note('','v-author')
      head.append(avatar(),note(el.matches('.important-notice')?'重要通知':'日常通知','badge'))
      el.prepend(head)
    }
    if(path==='map')for(const [i,el] of all('.facility').entries()){
      const label=q('.grow',el)
      const location=d.items?.[i]?.location
      if(label&&location&&!q('.facility-location',el))label.append(note(location,'small muted block facility-location'))
      const pin=q('img',el)
      if(pin)pin.alt=''
    }
  }

  function neighbors(owner,d){
    const bar=q('.comment-bar')
    if(bar){
      const list=note('','v-comments')
      list.append(note('评论','strong'))
      const post=all('.post').find(row=>q('.post-actions [data-id]',row)?.dataset.id===String(d.commentId))
      if(post)for(const reply of all('.reply',post)){reply.prepend(avatar());list.append(reply)}
      const dim=button('','v-scrim',()=>owner.closeComment())
      dim.setAttribute('aria-label','关闭面板')
      bar.before(dim);bar.prepend(list)
    }
    for(const report of all('.report-action'))text(report,'举报此动态')
    if(d.tab!=='clubs'||d.loading||d.error)return
    const holder=note('','v-clubs')
    q('.neighbor-tabs').after(holder)
    const links=all('.club-link')
    const more=links.find(l=>l.textContent.includes('兴趣小组'))
    if(more)more.remove()
    const groups=d.mobileGroups||[]
    for(const member of [true,false]){
      const choices=groups.filter(g=>g.joined===member)
      if(!choices.length)continue
      holder.append(section(member?'我的小组':'发现小组',member?'activities/index?view=mine':'activities/index?view=groups'))
      for(const g of choices){
        const row=button('','v-group',go('activities/index?view=groups'))
        row.append(photo(g.image,'v-thumb'),note(g.name+'小组','grow strong'))
        if(g.joined||account.role!=='resident')row.append(note(g.joined?'✓ 已加入':'查看 ›','v-link'))
        else {
          const join=button('＋ 加入','v-join',async()=>{
            join.disabled=true
            try{
              const {result}=await wx.cloud.callFunction({data:{action:'groupMembership',data:{category:g.id,joined:true}}})
              if(!result.ok)throw Error(result.message)
              g.joined=true
              if(page===owner){owner.justJoined=g.id;queueRender();toast('已加入'+g.name+'小组')}
            }catch(err){toast(err.message||'加入失败，请重试');join.disabled=false}
          })
          const line=note('','v-group-line')
          line.append(row,join);holder.append(line);continue
        }
        if(owner.justJoined===g.id){row.classList.add('v-joined');owner.justJoined=null}
        holder.append(row)
      }
    }
    if(!groups.length&&more)holder.append(more)
  }
  function aid(d){
    for(const row of all('.aid-record'))row.prepend(avatar())
    const head=q('.resident-aid-heading'),copy=q('.resident-aid-copy')
    if(!head||!copy)return
    const author=q('.muted',head),task=d.task
    if(author){head.prepend(author);author.prepend(q('.resident-aid-status'))}
    q('.phone-section',copy)?.remove()
    head.append(copy)
    const progress=q('.phone-progress')
    if(progress){
      const card=note('','v-aid-progress')
      progress.before(card);card.append(section('求助进度'),progress)
    }
    if(task.helperName){
      for(const el of all('.resident-aid .small'))if(el.textContent.trim().startsWith('接单邻居 ·'))el.remove()
      const helper=note('','v-helper')
      helper.append(section('帮忙邻居'),avatar(),document.createTextNode(task.helperName))
      const contact=q('.resident-aid-contact')
      if(contact)helper.append(contact)
      ;(q('.v-aid-progress')||head).after(helper)
    }
  }
  return {start,render,work}
})()
