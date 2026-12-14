const test=require('node:test')
const assert=require('node:assert/strict')
const {staticSite}=require('../web/static-site.cjs')
const {gunzipSync}=require('node:zlib')
const path=require('node:path')
test('Desktop and mobile releases cache only public versioned assets',async()=>{
 const serve=await staticSite(path.resolve(__dirname,'..'),{
  '/workbench':['web/index.html','text/html'],
  '/':['web/native.html','text/html'],
  ...Object.fromEntries(['device.js','motion.js','motion.css','desk.js','desk.css','native.js','native.css','app.js','style.css'].map(f=>['/'+f,['web/'+f,'text/plain']]))
 },{script:'sample',css:'sample'})
 function get(url,headers={}){
  const out={}
  out.ok=serve({headers},{setHeader(k,v){out[k]=v},end(bytes){out.body=bytes}},new URL(url,'http://local'))
  return out
 }
 const guest=get('/')
 assert.match(guest.body.toString(),/data-guest/)
 assert.match(guest['Cache-Control'],/no-store/)
 assert.doesNotMatch(get('/',{cookie:'binhe_session=abc'}).body.toString(),/data-guest/)
 const mobile=get('/',{'user-agent':'iPhone Mobile'})
 assert.match(mobile.body.toString(),/native-source.js\?v=/)
 const url=guest.body.toString().match(/\/desk.js\?v=\w+/)[0]
 const asset=get(url,{'accept-encoding':'gzip, br'})
 assert.match(asset['Cache-Control'],/immutable/)
 assert.deepEqual(gunzipSync(asset.body),get('/desk.js').body)
 assert.equal(get('/desk.js?v=old')['Cache-Control'],'no-cache')
 for(const route of ['/api/session','/api/repairs','/api/photo/1'])assert.equal(get(route).ok,false)
})
