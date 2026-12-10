const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const { build } = require('../web/build-native.cjs')

test('Web conversion retains page classes and converts native tag selectors', () => {
  const bundle = build()
  assert.match(bundle.css, /^body\s*\{/)
  assert.match(bundle.css, /\.page\s*\{[^}]*font-size:/)
  assert.doesNotMatch(bundle.css, /\.body\s*\{/)
  const context = { window: {} }
  vm.runInNewContext(bundle.script, context)
  const pages = context.window.NativeSource.pages
  assert.equal(Object.keys(pages).length, 14)
  assert.match(pages['pages/form/index'].css, /\.date-pickers \.native-picker\s*\{\s*flex: 1/)
  assert.match(pages['pages/map/index'].css, /\.facility img\s*\{/)
  const expressions = context.window.NativeSource.expressions
  assert.equal(expressions["important ? 'h1' : 'h2'"]({}), 'h2')
  assert.equal(expressions['!skipFirst || index > 0']({ index: 0 }), true)
  assert.equal(expressions['!skipFirst || index > 0']({ index: 0, skipFirst: true }), false)
})
