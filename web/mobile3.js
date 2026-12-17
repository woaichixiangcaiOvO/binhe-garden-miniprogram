/* Phone-only views. Keep native Page handlers for transactions, uploads and permission checks. */
const mobileScreens = (() => {
  let account
  const q=(sel,root=pageRoot)=>root.querySelector(sel)
  const all=(sel,root=pageRoot)=>Array.from(root.querySelectorAll(sel))
  const text=(el,value)=>{if(el)el.textContent=value}
  const button=(name,cls,run)=>Object.assign(makeButton(name,run),{className:cls})
  const go=path=>()=>visit('/pages/'+path)
  const photo=(url,cls)=>Object.assign(document.createElement('img'),{alt:'',src:url,className:cls})
  const avatar=()=>note('','v-avatar')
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
    const dateLabel=days=>{const now=new Date();now.setDate(now.getDate()-days);return [now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,'0')).join('-')}
    const dates={[dateLabel(0)]:'今天',[dateLabel(1)]:'昨天'}
    let last=''
    for(const item of d.messages){
      const day=item.time?.split(' ')[0]||'社区消息'
      if(day!==last){root.append(section(dates[day]||day));last=day}
      const row=button('','v-message',()=>owner.openMessage({currentTarget:{dataset:{key:item.key}}}))
      const copy=note(item.title,'grow strong')
      copy.append(note(item.excerpt||item.reason||'查看消息详情','small muted'))
      row.append(glyph(item.aidId?'aid':item.repairId?'repairs':item.activityId?'registered':'notices','v-icon'),copy,note(item.time?.split(' ').pop()||'','small muted'))
      row.classList.toggle('unread',!!item.unread)
      root.append(row)
    }
  }
  // Keep the original accessible button and replace only its decorative artwork.
  const glyphs={
    font:'M2 19 8 5l6 14M5 13h6m4 6 3.5-9 3.5 9m-5.5-3h4',
    shield:'M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM12 9v5',
    logout:'M10 4H5q-2 0-2 2v12q0 2 2 2h5m-1-8h12m-5-5 5 5-5 5',
    layers:'M2 8l10-6 10 6-10 6ZM2 12l10 6 10-6M2 16l10 6 10-6',
    bell:'M4 17q2-2 2-7a6 6 0 0 1 12 0q0 5 2 7ZM10 20q2 3 4 0M12 2v2',
    qr:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h3v3h-3ZM20 14v3M14 20h3m3 0h1',
    light:'M9 18h6M10 21h4M9 15c0-3-4-3-4-7a7 6 0 1 1 14 0c0 4-4 4-4 7Z',
    door:'M5 21V3h14v18M3 21h18M14 12h1',
    seat:'M4 5h16v7H4zM2 15h20M6 12v9m12-9v9',
    pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
    file:'M5 3h9l5 5v13H5ZM13 3v6h6M8 13h8M8 17h6',
    complete:'M5 12l5 5L19 7',
    registered:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5',
    clubs:'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M18 5a4 4 0 0 1 0 7m2 2q3 2 2 6',
    invite:'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 21v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2M19 6v6m-3-3h6',
    repairs:'M21.4 5.6l-4.2 4.2-3-3 4.2-4.2A6 6 0 0 0 10 10L3 17a2.83 2.83 0 0 0 4 4l7-7a6 6 0 0 0 7.4-8.4Z',
    aid:'M12 9C3 3 8 1 12 4c4-3 9-1 0 5ZM2 14l5-2 6 2c2 1 1 3-1 3l-4-1m6 0 6-3c2-1 3 2 1 3l-8 5-7-2-4 1',
    notices:'M3 9h5l11-5v15L8 14H3zM8 14l2 6H6l-1-6M22 10v3',
    map:'M3 20v-9h6v9M9 20V4h7v16m0-11h5v11M2 20h20M12 8h1m-1 4h1m-1 4h1',
    review:'M5 4h14v17H5zM9 2h6v4H9zM8 13l3 3 5-6',
    clock:'M12 3a9 9 0 1 0 .01 0M12 7v5l4 2',
    box:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10',
    power:'M13 2L4 14h7l-1 8 10-13h-8z',
    gym:'M7 7l10 10M3 8l5-5M2 5l3-3m11 19 5-5m-2 6 3-3M5 10l5-5m4 14 5-5',
    trash:'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
    bike:'M6 13a4 4 0 1 0 .1 0M18 13a4 4 0 1 0 .1 0M6 17l4-9 4 9 3-9h-4m-6 0h4',
    wash:'M5 3h2v2H5zm12 0h2v2h-2zM3 13V9h6v4m-3-3v11m12-11v11m-3-6 3-7 3 7z'
  }
  function glyph(name,style){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 24 24')
    svg.setAttribute('aria-hidden','true')
    svg.classList.add('v-glyph')
    if(style)svg.classList.add(style)
    const path=document.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d',glyphs[name]||glyphs.map)
    svg.append(path)
    return svg
  }
  function faultIcon(order){
    const label=[order.body,order.place].join(' ')
    const name=/灯|照明/.test(label)?'light':/门禁|单元门/.test(label)?'door':/长椅|座椅/.test(label)?'seat':'repairs'
    return glyph(name,'v-icon')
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
    const names={worker:['待开始','维修中','通知','设施'],resident:['报修','互助','通知','设施'],office:['受理派单','内容审核','发布通知','设施查询']}
    all('.service').forEach((el,i)=>{
      const label=q('.service-label',el)
      const kind=['repairs','aid','notices','map'].find(key=>el.classList.contains(key))
      const icon=({office:{repairs:'review',aid:'shield'},resident:{notices:'bell',map:'layers'},worker:{aid:'clock',notices:'bell'}})[role]?.[kind]||kind
      q('.service-icon-wrap',el)?.append(glyph(icon))
      if(label && names[role]?.[i]){const name=names[role][i];el.setAttribute('aria-label',label.textContent);text(label,name)}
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
      row.append(item.photos?.[0]?photo(item.photos[0],'v-thumbnail'):faultIcon(item),copy,note(item.label||({assigned:'待开始',working:'维修中',waiting:'待受理'})[item.state],'badge '+item.state))
      if(worker)row.append(note(item.state==='working'?'填写维修结果':'查看并开始维修','v-open'))
      host.append(row)
    }
  }
  function profile(role,root){
    const area=q('.me-links'), selector=q('.class-switch'), settings=all('.me-links').at(-1)
    if(!area)return
    if(selector&&settings)settings.append(selector)
    const icons={repairs:role==='office'?'review':'repairs',aid:'aid',registered:'registered',clubs:'layers',moderation:'shield',notice:'notices','resident-invites':'qr'}
    const clubs=q('[data-name=clubs]'),calendar=q('[data-name=registered]')
    if(clubs&&calendar)calendar.before(clubs)
    for(const row of all('.menu-row',settings||root)){
      if(q('.large-switch',row))row.prepend(glyph('font','v-menu-icon'))
      else if(row.textContent.includes('隐私'))row.prepend(glyph('shield','v-menu-icon'))
    }
    if(selector)selector.prepend(glyph('clubs','v-menu-icon'))
    for(const image of all('.me-links .menu-icon,.me-links .menu-calendar')){
      const name=icons[image.closest('[data-name]')?.dataset.name]
      if(name)image.replaceWith(glyph(name,'v-menu-icon'))
    }
    function menu(label,path,icon){
      const b=button('','menu-row',go(path))
      b.append(glyph(icon,'v-menu-icon'),note(label,'grow'),note('›','arrow'))
      area.append(b)
    }
    if(role==='worker'){
      menu('任务记录','repairs/index?filter=closed','clock')
      menu('社区通知','notices/index','bell')
      menu('设施查询','map/index','layers')
      text(q('[data-name=repairs] .grow'),'维修任务')
    }
    const logout=button('退出登录','v-logout',()=>dialog({title:'退出登录？',content:'退出后需要重新登录。',confirmText:'退出登录',success:async({confirm})=>{
      if(!confirm)return
      try{const r=await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
        if(r.ok){location.href='/login';return}}catch{}
      toast('退出失败，请稍后重试')
    }}))
    logout.prepend(glyph('logout','v-menu-icon'))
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
      b.append(resident?faultIcon(t):avatar(),copy,note(t.label,'badge '+t.state))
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
    q('.detail-summary .repair-icon')?.replaceWith(faultIcon(d.order))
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
    if(d.kind==='notice'){
      q('.notice-document-row')?.prepend(glyph('file'))
      for(const item of all('.result-option'))item.setAttribute('aria-pressed',String(item.classList.contains('chosen')))
    }
    if(d.kind==='profile'){
      const member=q('.member-fields')
      if(member){const portrait=avatar();portrait.classList.add('v-profile-photo');member.before(portrait);const address=q('.profile-address');if(address)member.append(address)}
    }
    if(d.kind==='result'&&d.order){
      q('.order-note')?.remove()
      const lead=note('','v-order'),copy=note(d.order.body,'grow strong')
      copy.append(note(d.order.place,'small muted'));lead.append(avatar(),copy);root.prepend(lead)
    }
    if(d.kind==='repair'){
      const caption=q('.repair-fields > .field-label')
      if(caption){
        const media=note('','v-media')
        caption.before(media)
        media.append(caption,...all('.repair-fields > .photo-grid,.repair-fields > .upload'))
      }
      all('.repair-fields .phone-section').forEach(el=>el.remove())
      const fields=all('.repair-fields .field').filter(f=>q('.repair-picker,input[data-key]',f))
      if(fields.length){
        const group=note('','v-form-group')
        fields[0].before(group);group.append(...fields)
      }
    }
    for(const el of all('.field input[maxlength],.field textarea[maxlength],.publish-text')){
      if(d.kind==='event'&&el.matches('[data-key=title]'))continue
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
    for(const img of all('img[src$="/binbin-avatar.jpg"]'))img.classList.add('v-resident-art')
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
    if(path==='activities'){
      for(const row of all('.joined-group-row')){
        const exit=q('.joined-group-exit',row)
        if(exit){text(exit,'•••');exit.title='管理小组'}
      }
      for(const el of all('.activity-info')){
        const time=q('.activity-time',el),place=time?.nextElementSibling
        if(time&&place?.matches('.summary')){
          const meta=note('','v-activity-meta')
          time.before(meta)
          time.prepend(glyph('clock'));place.prepend(glyph('pin'));meta.append(time,place)
        }
      }
    }
    for(const file of all('.notice-document-link'))file.prepend(glyph('file'))
    if(path==='map'){q('.map-search .green')?.replaceWith(glyph('search'));text(q('.map-example'),'示例位置 · 仅供体验')}
    if(path==='map')for(const [i,el] of all('.facility').entries()){
      const label=q('.grow',el)
      const location=d.items?.[i]?.location
      if(label&&location&&!q('.facility-location',el))label.append(note(location,'small muted block facility-location'))
      const pin=q('img',el)
      if(pin)pin.replaceWith(glyph(['box','power','gym','trash','bike','wash'][d.items[i]?.id-1]))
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
    const complete=q('.finished .completion')
    if(complete){
      const check=glyph('complete','v-complete')
      check.removeAttribute('aria-hidden')
      check.setAttribute('role','img')
      check.setAttribute('aria-label','已完成')
      complete.replaceWith(check)
    }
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
