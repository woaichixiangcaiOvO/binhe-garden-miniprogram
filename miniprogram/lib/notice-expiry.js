function deadline(notice) {
  return notice?.expires_at ? Date.parse(notice.expires_at) : Infinity
}

function expired(notice, now = Date.now()) {
  return deadline(notice) <= now
}

function schedule(notices, onExpiry) {
  const next = Math.min(...notices.map(deadline))
  if (!Number.isFinite(next)) return null
  return setTimeout(onExpiry, Math.min(24 * 60 * 60 * 1000, Math.max(0, next - Date.now())))
}

function isImportant(notice) {
  return /停水|停电|断水|断电|暂停(?:供水|供电)|(?:供水|供电)(?:暂停|中断)/.test(notice.title || '')
}

module.exports = { expired, schedule, isImportant }
