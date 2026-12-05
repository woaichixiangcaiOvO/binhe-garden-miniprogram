const datePattern = '(?:(?:\\d{4}\\s*年\\s*)?\\d{1,2}\\s*月\\s*\\d{1,2}\\s*[日号]|\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2})'
const periodPattern = /^(凌晨|上午|中午|下午|晚上|晚)/
const clockPattern = '(?:(?:凌晨|上午|中午|下午|晚上|晚)\\s*)?(?:[01]?\\d|2[0-3])(?::[0-5]\\d|[点时](?:[0-5]?\\d分|半)?)(?!\\d)'
const rangePattern = new RegExp(
  `(${datePattern})\\s*(${clockPattern})[ \\t]*(?:至|到|[-~～—–－]+)\\s*(${datePattern}|次日)?\\s*(${clockPattern})`, 'g'
)

function parseDate(value, fallbackYear) {
  const parts = value.match(/\d+/g)
  if (parts.length === 2) parts.unshift(fallbackYear)
  const date = parts.map(part => part.padStart(2, '0')).join('-')
  const timestamp = Date.parse(date + 'T00:00:00Z')
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null
}

function parseClock(value, inheritedPeriod) {
  const [hour, minute = '0'] = value.match(/\d+/g)
  const period = value.match(periodPattern)?.[0] || inheritedPeriod
  let hours = Number(hour)
  if (period) {
    if (hours > 12 || (period === '中午' && hours < 11)) return null
    if (['下午', '晚上', '晚'].includes(period) && hours < 12) hours += 12
    if (period === '凌晨' && hours === 12) hours = 0
  }
  return `${String(hours).padStart(2, '0')}:${value.endsWith('半') ? '30' : minute.padStart(2, '0')}`
}

function dateFields(text, today) {
  const ranges = [...text.matchAll(rangePattern)]
  // Standalone times may describe another window, so require one unambiguous pair.
  if (ranges.length !== 1 || [...text.matchAll(new RegExp(clockPattern, 'g'))].length !== 2) return {}
  const [, start, firstClock, end, lastClock] = ranges[0]
  const startDate = parseDate(start, today.slice(0, 4))
  if (!startDate) return {}
  let endDate = startDate
  if (end === '次日') {
    endDate = new Date(Date.parse(startDate + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  } else if (end) {
    endDate = parseDate(end, startDate.slice(0, 4))
  }
  const period = !end && firstClock.match(periodPattern)?.[0]
  const startTime = parseClock(firstClock)
  const endTime = parseClock(lastClock, period)
  if (!endDate || !startTime || !endTime || endDate + endTime <= startDate + startTime) return {}
  return { startDate, startTime, endDate, endTime }
}

function affectedArea(text) {
  const labeled = [...text.matchAll(/(?:影响范围|涉及范围|停水范围|停电范围)[ \t]*:[ \t]*([^。；;\n]{1,120})(?=[。；;\n]|$)/g)]
  if (labeled.length > 1) return ''
  if (labeled.length === 1) return labeled[0][1].trim()
  const matches = [...text.matchAll(/(?:^|[，,。；;\n])\s*([^，,。；;\n]{1,100}?(?:幢|栋|号楼|单元|商铺|区域)[^，,。；;\n]{0,20}?)\s*(?:暂停供水|暂停供电|临时停水|临时停电|停水|停电)(?=[，,。；;\s]|$)/g)]
  return matches.length === 1 ? matches[0][1].trim().replace(/将$/, '').trim() : ''
}

function recognizeNotice(source, today) {
  const cleaned = source.replace(/[０-９：]/g, value => String.fromCharCode(value.charCodeAt(0) - 0xfee0))
  const result = dateFields(cleaned, today)
  const impact = affectedArea(cleaned)
  if (impact) result.impact = impact
  return result
}

module.exports = { recognizeNotice }
