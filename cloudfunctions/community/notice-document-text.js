const path = require('node:path')
const { TextDecoder } = require('node:util')
const yauzl = require('yauzl')
const { SaxesParser } = require('saxes')

const maxText = 20000
const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const strictWordNamespace = 'http://purl.oclc.org/ooxml/wordprocessingml/main'

function readWordXml(bytes) {
  let root = false
  let inText = false
  let result = ''
  const isWord = tag => tag.uri === wordNamespace || tag.uri === strictWordNamespace
  const parser = new SaxesParser({ xmlns: true })
  parser.on('doctype', () => { throw new Error('Unexpected document type') })
  parser.on('opentag', tag => {
    if (!root) {
      if (!isWord(tag) || tag.local !== 'document') throw new Error('Invalid Word document')
      root = true
    }
    if (!isWord(tag)) return
    if (tag.local === 't') inText = true
    if (tag.local === 'tab') result += '\t'
    if (tag.local === 'br') result += '\n'
  })
  parser.on('text', value => { if (inText) result += value })
  parser.on('closetag', tag => {
    if (!isWord(tag)) return
    if (tag.local === 't') inText = false
    if (tag.local === 'p') result += '\n'
  })
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close()
  return result
}

async function readWord(bytes) {
  const zip = await yauzl.fromBufferPromise(bytes, { lazyEntries: true, validateEntrySizes: true })
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== 'word/document.xml') continue
      if (entry.uncompressedSize > 1024 * 1024) return ''
      const stream = await zip.openReadStreamPromise(entry)
      const chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      return readWordXml(Buffer.concat(chunks))
    }
    throw new Error('Missing Word document')
  } finally {
    zip.close()
  }
}

async function readPdf(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const assets = path.dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/')
  const task = getDocument({
    data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, stopAtErrors: true,
    cMapUrl: assets + '/cmaps/', cMapPacked: true,
    standardFontDataUrl: assets + '/standard_fonts/',
    wasmUrl: assets + '/wasm/'
  })
  try {
    const pdf = await task.promise
    if (pdf.numPages > 12) return ''
    const pages = []
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo)
      const { items } = await page.getTextContent()
      pages.push(items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join(''))
      page.cleanup()
    }
    return pages.join('\n')
  } finally {
    await task.destroy()
  }
}

async function extractNoticeText(bytes, extension) {
  const pdf = extension === 'pdf'
  const signature = pdf ? '%PDF-' : 'PK\x03\x04'
  if (!bytes.subarray(0, signature.length).equals(Buffer.from(signature))) throw new Error('Invalid document signature')
  const result = (await (pdf ? readPdf(bytes) : readWord(bytes))).trim()
  return result.length <= maxText ? result : ''
}

module.exports = { extractNoticeText }
