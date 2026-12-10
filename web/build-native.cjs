const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../miniprogram')

function parse(source) {
  const document = { children: [] }
  const stack = [document]
  let cursor = 0
  while (cursor < source.length) {
    if (source.startsWith('<!--', cursor)) { cursor = source.indexOf('-->', cursor) + 3; continue }
    if (source[cursor] !== '<') {
      const end = source.indexOf('<', cursor)
      const text = source.slice(cursor, end < 0 ? source.length : end)
      if (text.trim()) stack.at(-1).children.push({ text })
      cursor = end < 0 ? source.length : end
      continue
    }
    let quote = ''
    let end = cursor + 1
    for (; end < source.length; end++) {
      const character = source[end]
      if (quote) { if (character === quote) quote = '' }
      else if (character === '"' || character === "'") quote = character
      else if (character === '>') break
    }
    const tag = source.slice(cursor + 1, end)
    cursor = end + 1
    if (tag.startsWith('/')) { stack.pop(); continue }
    const name = /^[-\w]+/.exec(tag)?.[0]
    if (!name) throw new Error('Unsupported template tag')
    const attributes = {}
    for (const match of tag.slice(name.length).matchAll(/([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
      attributes[match[1]] = match[2] ?? match[3] ?? true
    }
    const item = { tag: name, attributes, children: [] }
    stack.at(-1).children.push(item)
    if (!tag.endsWith('/')) stack.push(item)
  }
  if (stack.length !== 1) throw new Error('Unclosed WXML tags')
  return document.children
}

function convertCss(source) {
  return source.replace(/(-?\d*\.?\d+)rpx\b/g, 'calc($1 * var(--rpx))')
    .replace(/(?<![\w.-])image\b/g, 'img')
    .replace(/(?<![\w.-])picker\b/g, '.native-picker')
    .replace(/(?<![\w.-])page(?=\s*[{,])/g, 'body')
}

function build() {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const modules = []
  const pages = {}
  const expressions = new Map()
  function scan(value) {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/{{([\s\S]*?)}}/g)) {
        const expression = match[1].trim()
        if (!expressions.has(expression)) {
          let code = expression
          if (/^\w+\s*:/.test(code) || code.startsWith('...')) code = '({' + code + '})'
          // WXML treats properties of absent records as empty values.
          code = code.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\?\.|\.(?=[A-Za-z_$])/g,
            token => token === '.' ? '?.' : token)
          // Compile the repository's expressions at build time. No browser eval is needed.
          new Function('scope', 'with(scope){return (' + code + ')}')
          // Missing WXML variables behave as undefined, including inside ternaries
          // and negation. A bare with(scope) would throw before evaluating them.
          expressions.set(expression, 'function(scope){try{with(new Proxy(scope,{has:()=>true})){return (' + code + ')}}catch{return undefined}}')
        }
      }
    } else if (Array.isArray(value)) value.forEach(scan)
    else if (value && typeof value === 'object') Object.values(value).forEach(scan)
  }
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.name.endsWith('.js') && !entry.name.startsWith('store')) {
        const id = path.relative(root, file).replaceAll('\\', '/')
        modules.push(JSON.stringify(id) + ':function(require,module,exports,Page,wx,getApp,getCurrentPages){\n' + fs.readFileSync(file, 'utf8') + '\n}')
      }
    }
  }
  walk(path.join(root, 'lib'))
  walk(path.join(root, 'pages'))
  for (const route of app.pages) {
    const file = path.join(root, route)
    const templates = {}
    function loadTemplate(templateFile) {
      const tree = parse(fs.readFileSync(templateFile, 'utf8'))
      for (const item of tree) {
        if (item.tag === 'import') loadTemplate(path.resolve(path.dirname(templateFile), item.attributes.src))
        if (item.tag === 'template' && item.attributes.name) templates[item.attributes.name] = item.children
      }
      return tree
    }
    const tree = loadTemplate(file + '.wxml')
    pages[route] = {
      tree, templates,
      config: JSON.parse(fs.readFileSync(file + '.json', 'utf8')),
      css: fs.existsSync(file + '.wxss') ? convertCss(fs.readFileSync(file + '.wxss', 'utf8')) : '',
    }
    scan(pages[route])
  }
  return {
    script: 'window.NativeSource={modules:{' + modules.join(',') + '},pages:' + JSON.stringify(pages)
      + ',expressions:{' + [...expressions].map(([key, code]) => JSON.stringify(key) + ':' + code).join(',')
      + '},tabs:' + JSON.stringify(app.tabBar.list) + '};',
    css: convertCss(fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')),
    inventory: app.pages,
  }
}
module.exports = { build, parse }
