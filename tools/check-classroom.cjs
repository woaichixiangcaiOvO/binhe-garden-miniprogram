const {spawn}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const password=randomUUID()
const port=43721
const storage=require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'classroom-check-'))
const launch=()=>spawn(process.execPath,['-e',"require('./web/server.cjs');process.on('message',()=>process.emit('SIGTERM'))"],{env:{...process.env,PORT:String(port),BINHE_WEB_DATA:storage,BINHE_ADMIN_LOGIN:'admin',BINHE_ADMIN_PASSWORD:password},stdio:['ignore','pipe','inherit','ipc']})
let child=launch()
function client(){
 let cookie=''
 return async (route,data,status=200)=>{
 const r=await fetch('http://127.0.0.1:'+port+'/api/'+route,{headers:{'content-type':'application/json',cookie},method:data?'POST':'GET',body:data?JSON.stringify({requestId:randomUUID(),...data}):undefined})
 const next=r.headers.get('set-cookie')
 if(next)cookie=next.split(';')[0]
 const value=await r.json()
 assert.equal(r.status,status,route+' '+JSON.stringify(value))
 return value
 }
}
;(async()=>{
 try{
 while(!String((await once(child.stdout,'data'))[0]).includes('滨和花园 Web')){}
 const a=client(),b=client(),admin=client()
 const input={login:'student1',password,confirm:password,role:'resident'}
 await a('classroom',{...input,role:'admin'},422)
 await a('classroom',{...input,confirm:'bad'},422)
 const first=await a('classroom',input)
 assert(first.address && first.classroom)
 await b('classroom',input,422)
 const second=await b('classroom',{...input,login:'student2'})
 assert.notEqual(first.address,second.address)
 await admin('login',{login:'admin',password})
 await admin('experience-role',{role:'office'},403)
 await a('experience-role',{role:'admin'},422)
 const {id}=await a('create',{body:'灯不亮',place:'楼道'})
 const change=role=>a('experience-role',{role})
 await change('worker')
 await change('office')
 await a('invite-homes?q=1',undefined,403)
 assert.deepEqual(await admin('staff'),[])
 const workers=await a('workers')
 assert.equal(workers.length,1)
 assert((await a('repairs')).orders.some(row=>row.id===id))
 assert(!(await b('repairs')).orders.some(row=>row.id===id))
 await b('experience-role',{role:'office'})
 assert((await b('repairs')).orders.some(row=>row.id===id))
 await a('assign',{id,workerId:workers[0].id})
 await change('worker')
 await a('start',{id})
 await a('result',{id,outcome:'fixed',body:'已修好'})
 assert.equal((await change('resident')).address,first.address)
 await a('confirm',{id})
 await a('logout',{})
 child.send('stop')
 await once(child,'exit')
 process.env.BINHE_VERIFY_CLASSROOM='1'
 child=launch()
 while(!String((await once(child.stdout,'data'))[0]).includes('滨和花园 Web')){}
 assert.equal((await a('login',{login:input.login,password})).address,first.address)
 console.log('PASS classroom signup, isolation, roles, repair lifecycle and login')
 }finally{child.kill()}
})().catch(error=>{console.error(error);process.exitCode=1})
