// Reproduce a cross-origin hosting frame taller than the phone's visible area.
// Uses only check-native-web's disposable database and authenticated fixture.
const http = require('node:http')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

module.exports = async ({ resident, pageFor, repairId, base, output, errors }) => {
  const overflow = process.env.BINHE_EMBED_OVERFLOW === 'hidden' ? 'hidden' : 'visible'
  const host = http.createServer((req, res) => {
    const query = new URL(req.url, 'http://localhost').searchParams
    const gap = Number(query.get('gap')) || 0
    const top = Number(query.get('top')) || 0
    const route = query.get('route') || 'pages/me/index'
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:${overflow}}header{height:${top}px}iframe{display:block;width:100%;height:calc(100vh + ${gap}px);border:0}</style><header>手机浏览器嵌入框架检查</header><iframe src="${base}/#/${route}"></iframe>`)
  })
  host.listen(0, '127.0.0.1'); await once(host, 'listening')
  const parent = `http://127.0.0.1:${host.address().port}`
  const office = await pageFor('office')
  const pages = {resident:await resident.context().newPage(),office:await office.context().newPage()}
  for (const p of Object.values(pages)) {
    // Authorize this test-only parent in the intercepted browser response.
    // Production CSP is unchanged and continues to allow only ModelScope/self.
    await p.route(base + '/**', async route => {
      if (!route.request().isNavigationRequest()) return route.continue()
      const response = await route.fetch()
      const headers = {...response.headers()}
      headers['content-security-policy'] = headers['content-security-policy'].replace(/frame-ancestors[^;]*/, 'frame-ancestors ' + parent)
      await route.fulfill({response,headers})
    })
    p.on('pageerror', e => errors.push(e.message))
  }
  const rows = [], failures = []
  const directory = path.join(output, 'embedded')
  fs.mkdirSync(directory, { recursive: true })
  const routes = [
    ['me', 'pages/me/index', '#native-tabs'],
    ['repair', 'pages/form/index?kind=repair', '.fixed'],
    ['aid', 'pages/neighbors/index', '.floating'],
    ['post', 'pages/post/index', '.publish-footer'],
    ['activities', 'pages/activities/index', '.activity-create'],
    ['privacy', 'pages/me/index', '#native-dialog[open]'],
    ['comments', 'pages/neighbors/index', '.comment-bar'],
    ['comments-keyboard', 'pages/neighbors/index', '.comment-bar'],
    ['workers', 'pages/repair-detail/index?id='+repairId, '.bottom-sheet', 'office'],
    ['toast', 'pages/me/index', '#native-toast:not([hidden])'],
  ]
  try {
    for (const width of [320,390]) for (const large of [false,true]) for (const gap of [0,56,84]) for (const [name,route,selector,role='resident'] of routes) {
      const p = pages[role]
      await p.setViewportSize({width,height:844})
      await resident.evaluate(large => localStorage.setItem('binhe.garden.formal.large', JSON.stringify(large)), large)
      await p.goto(parent + '/?gap=' + gap + '&top=24&route=' + encodeURIComponent(route))
      await p.frameLocator('iframe').locator('#native-page > .page').waitFor()
      const frame = p.frames().find(f => f.url().startsWith(base))
      await frame.locator('#native-page > .page').waitFor()
      if (name === 'aid') await frame.getByRole('button',{name:'邻里互助',exact:true}).click()
      await frame.waitForFunction(() => !/正在加载|正在连接/.test(document.querySelector('#native-page')?.innerText || ''))
      if (name === 'privacy') await frame.getByRole('button',{name:/用户隐私保护指引/}).click()
      if (name.startsWith('comments')) await frame.getByRole('button',{name:'评论',exact:true}).first().click()
      if (name === 'comments-keyboard') await frame.evaluate(() => {
        Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>innerHeight-260})
        visualViewport.dispatchEvent(new Event('resize'))
      })
      if (name === 'workers') await frame.getByRole('button',{name:'选择维修人员',exact:true}).click()
      if (name === 'toast') await frame.evaluate(() => wx.showToast({title:'底部提示消息可见性检查'}))
      await frame.locator(selector).waitFor()
      // IntersectionObserver and resize callbacks are asynchronous rendering work.
      await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      for (const height of [844,650,844]) {
        await p.setViewportSize({width,height})
        await frame.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
        const parentRect = await p.locator('iframe').boundingBox()
        const rect = await frame.locator(selector).boundingBox()
        // Playwright boundingBox is already relative to the top-level viewport.
        const keyboard = name === 'comments-keyboard' ? 260 : 0
        const visibleBottom = keyboard ? Math.min(height,parentRect.y+parentRect.height-keyboard) : height
        const row = {name,width,large,gap,height,visibleBottom,frameTop:parentRect.y,top:rect.y,bottom:rect.y+rect.height}
        rows.push(row)
        if (row.top < parentRect.y - 1 || row.bottom > visibleBottom + 1) failures.push(row)
      }
      if (width === 390 && !large && gap === 84) await p.screenshot({path:path.join(directory,name+'.png')})
    }
    fs.writeFileSync(path.join(directory,'audit.json'),JSON.stringify({overflow,cases:rows,failures,errors},null,2))
    console.log('EMBEDDED VIEWPORT',rows.length,'checks',failures.length,'failures',JSON.stringify(failures.slice(0,4)))
    assert.equal(failures.length,0)
    assert.deepEqual(errors,[])
  } finally { await Promise.all(Object.values(pages).map(p=>p.close())); await new Promise(r => host.close(r)) }
}
