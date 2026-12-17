const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')

// Rebuild only the system catalog. Read business rows from an isolated copy,
// never run a migration or write a checkpoint on the damaged volume.
async function inventory(db, classroom) {
  const tables = {}
  const { rows } = await db.query("SELECT tablename FROM pg_tables WHERE schemaname='binhe' ORDER BY 1")
  for (const { tablename: name } of rows) {
    assert(/^[a-z_0-9]+$/.test(name))
    tables[name] = (await db.query(`SELECT count(*) n, sum(hashtextextended(to_jsonb(t)::text,0))::text digest FROM binhe."${name}" t`)).rows[0]
  }
  if (classroom) {
    assert(tables.class_roles && tables.web_users && tables.accounts && tables.web_settings.n)
    assert(tables.class_roles.n >= tables.web_users.n)
    return tables
  }
  assert(tables.web_users.n >= 2 && tables.accounts.n && tables.web_settings.n)
  assert((await db.query('SELECT 1 FROM binhe.web_users WHERE admin')).rows.length)
  return tables
}

// Bound concurrent file operations on the network mount.
async function copyTree(source, target) {
  const files = []
  async function list(from, to) {
    await fs.mkdir(to)
    for (const entry of await fs.readdir(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name)
      const dst = path.join(to, entry.name)
      if (entry.isDirectory()) await list(src, dst)
      else {
        assert(entry.isFile())
        files.push([src, dst])
      }
    }
  }
  await list(source, target)
  await Promise.all(Array.from({length: 12}, async () => {
    while (files.length) {
      const [src, dst] = files.pop()
      await fs.copyFile(src, dst, fs.constants.COPYFILE_EXCL)
    }
  }))
}

async function rebuild(source, target, install, classroom = false) {
  const existing = await fs.stat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing) {
    await fs.access(path.join(target, 'global/pg_control'))
    await fs.access(path.join(target, 'verified-copy'))
    return target
  }
  await fs.access(path.join(source, 'global/pg_control'))
  const work = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'binhe-catalog-'))
  const stage = path.join(work, 'new')
  const copy = path.join(work, 'copy')
  console.log('Copying previous database for logical recovery')
  await copyTree(source, copy)
  const old = new PGlite(copy, {onStderr(line) {
    if (/PANIC|FATAL|checkpoint|could not read/i.test(line)) console.error('Recovery:',line.slice(0,180))
    return false
  }})
  if (classroom) {
    await old.exec('SET enable_indexscan=off; SET enable_bitmapscan=off; SET enable_indexonlyscan=off')
  }
  const before = await inventory(old, classroom)
  console.log('Read', Object.keys(before).length, 'business tables')
  const fresh = new PGlite(stage)
  await install(fresh)
  const names = Object.keys(before)
  if (classroom) console.log('Classroom verified source rows',before.web_users.n,before.class_roles.n)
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
  console.log('Copying reconstructed catalog to persistent storage')
  const saved = path.join(await fs.mkdtemp(target + '-stage-'), 'data')
  await copyTree(stage, saved)
  const check = new PGlite(saved)
  const after = await inventory(check, classroom)
  assert.deepEqual(after, before, 'Business data verification failed')
  await check.close()
  await fs.writeFile(path.join(saved, 'verified-copy'), 'verified', { flag: 'wx' })
  await fs.rename(saved, target)
  console.log('Verified logical copy after reopening')
  return target
}
module.exports = { rebuild, copyTree }
