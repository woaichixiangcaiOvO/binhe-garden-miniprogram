const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')

// Rebuild only the system catalog. Read business rows from an isolated copy,
// never run a migration or write a checkpoint on the damaged volume.
async function inventory(db) {
  const tables = {}
  const { rows } = await db.query("SELECT tablename FROM pg_tables WHERE schemaname='binhe' ORDER BY 1")
  for (const { tablename: name } of rows) {
    assert(/^[a-z_0-9]+$/.test(name))
    tables[name] = (await db.query(`SELECT count(*) n, sum(hashtextextended(to_jsonb(t)::text,0))::text digest FROM binhe."${name}" t`)).rows[0]
  }
  assert(tables.web_users.n >= 2 && tables.accounts.n && tables.web_settings.n)
  assert((await db.query('SELECT 1 FROM binhe.web_users WHERE admin')).rows.length)
  return tables
}

async function rebuild(source, target, install) {
  const existing = await fs.stat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing) {
    await fs.access(path.join(target, 'global/pg_control'))
    await fs.access(path.join(target, 'verified-copy'))
    return target
  }
  await fs.access(path.join(source, 'global/pg_control'))
  const work = await fs.mkdtemp(target + '-stage-')
  const stage = path.join(work, 'new')
  const copy = path.join(work, 'copy')
  console.log('Copying previous database for logical recovery')
  await fs.cp(source, copy, { recursive: true, force: false, errorOnExist: true })
  const old = new PGlite(copy)
  const before = await inventory(old)
  console.log('Read', Object.keys(before).length, 'business tables')
  const fresh = new PGlite(stage)
  await install(fresh)
  const names = Object.keys(before)
  await fresh.transaction(async tx => {
    await tx.exec('TRUNCATE ' + names.map(name => 'binhe."' + name + '"').join(','))
    await tx.exec("SET LOCAL session_replication_role = replica")
    for (const name of names) {
      const table = 'binhe."' + name + '"'
      for (let i = 0; i < Number(before[name].n); i += 8) {
        const { rows } = await old.query(`SELECT to_jsonb(t)::text payload FROM ${table} t ORDER BY ctid LIMIT 8 OFFSET ${i}`)
        for (const row of rows) {
          await tx.query(`INSERT INTO ${table} OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`, [row.payload])
        }
      }
    }
    const seq = await old.query("SELECT sequencename FROM pg_sequences WHERE schemaname='binhe'")
    for (const { sequencename: name } of seq.rows) {
      assert(/^[a-z_0-9]+$/.test(name))
      const state = (await old.query(`SELECT last_value::text AS value,is_called FROM binhe."${name}"`)).rows[0]
      await tx.query('SELECT setval($1::regclass,$2::bigint,$3::boolean)', ['binhe.' + name, state.value, state.is_called])
    }
  })
  await old.close()
  await fresh.exec('CHECKPOINT')
  await fresh.close()
  const check = new PGlite(stage)
  const after = await inventory(check)
  assert.deepEqual(after, before, 'Business data verification failed')
  await check.close()
  await fs.writeFile(path.join(stage, 'verified-copy'), 'verified', { flag: 'wx' })
  await fs.rename(stage, target)
  console.log('Verified logical copy after reopening')
  return target
}
module.exports = { rebuild }
