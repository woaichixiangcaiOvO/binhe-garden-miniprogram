// One-off recovery for the 2026-12-13 PGlite 0.6.1 incident.
// The original volume directory is read-only throughout. Never retry on the live copy.
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')

function crc32c(bytes) {
  let crc = -1
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0)
  }
  return (~crc) >>> 0
}

function restoreRecord(ctrl, wal) {
  assert.equal(ctrl.readUInt32LE(308), crc32c(ctrl.subarray(0, 308)))
  const lsn = ctrl.readBigUInt64LE(32)
  assert.equal(lsn, ctrl.readBigUInt64LE(40)) // shutdown checkpoint, no earlier redo
  const offset = Number(lsn % 16777216n)
  assert.equal(wal.length, 16777216)
  assert.equal(wal.readUInt16LE(0), 0xd122)
  assert.equal(wal.readBigUInt64LE(24), ctrl.readBigUInt64LE(0))
  assert.equal(wal.readBigUInt64LE(8), lsn - BigInt(offset))
  assert(offset >= 40 && offset + 122 <= 8192)
  // Keep the long page header, remove the conflicting continuation in the copy.
  wal.writeUInt16LE(2, 2)
  wal.fill(0, 16, 24)
  wal.fill(0, 40)
  const record = wal.subarray(offset, offset + 122)
  record.writeUInt32LE(record.length)
  record[24] = 255
  record[25] = 96
  ctrl.copy(record, 26, 40, 136)
  record.writeUInt32LE(crc32c(Buffer.concat([record.subarray(24), record.subarray(0, 20)])), 20)
}

async function inventory(db) {
  const { rows } = await db.query("SELECT tablename FROM pg_tables WHERE schemaname='binhe' ORDER BY tablename")
  const totals = {}
  for (const { tablename } of rows) {
    assert(/^[a-z_0-9]+$/.test(tablename))
    const result = await db.query(`SELECT count(*) AS n, sum(hashtextextended(row_to_json(t)::text,0))::text AS digest FROM binhe."${tablename}" t`)
    totals[tablename] = result.rows[0]
  }
  assert(totals.web_users.n >= 2 && totals.accounts.n >= 1 && totals.web_settings.n >= 1)
  assert((await db.query('SELECT 1 FROM binhe.web_users WHERE admin')).rows.length)
  return totals
}

async function recover(source) {
  const target = source + '-recovered-20261213'
  if (await fs.stat(target).catch(e => { if (e.code !== 'ENOENT') throw e })) {
    await fs.access(path.join(target, 'global/pg_control'))
    return target
  }
  const ctrl = await fs.readFile(path.join(source, 'global/pg_control'))
  assert.equal(ctrl.subarray(8, 56).toString('hex'), '710700008d95130c0600000000000000ee3a1e6b00000000580000020000000058000002000000000100000001000000')
  const walName = 'pg_wal/000000010000000000000002'
  const wal = await fs.readFile(path.join(source, walName))
  assert.equal(wal.findLastIndex(v => v !== 0), 441680)
  restoreRecord(ctrl, wal)
  const stage = path.join(await fs.mkdtemp(target + '-stage-'), 'data')
  await fs.cp(source, stage, { recursive: true, force: false, errorOnExist: true })
  await fs.writeFile(path.join(stage, walName), wal)
  const db = new PGlite(stage, { onStderr(line) {
    if (/FATAL|PANIC/.test(line)) console.error(line.slice(0, 160))
    return false
  } })
  await db.waitReady
  const before = await inventory(db)
  await db.exec('REINDEX SCHEMA binhe')
  await db.exec('CHECKPOINT')
  await db.close()
  const check = new PGlite(stage)
  assert.deepEqual(await inventory(check), before)
  await check.close()
  await fs.rename(stage, target)
  return target
}
module.exports = { recover, restoreRecord }

