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

module.exports = { expired, schedule }
