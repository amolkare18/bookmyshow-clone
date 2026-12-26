import { readFile } from 'node:fs/promises'

async function needsSchedule(db) {
  const result = await db.query('SELECT 1 FROM app.shows WHERE starts_at > now() LIMIT 1')
  return result.rowCount === 0
}

// Optional for hosted demos. schedule.sql inserts only new shows and their
// seats in one statement, with ON CONFLICT for simultaneous cold starts.
export async function refreshDemoSchedule(pool) {
  if (await needsSchedule(pool)) {
    const sql = await readFile(new URL('../../../database/schedule.sql', import.meta.url), 'utf8')
    await pool.query(sql)
  }
}

// Install the original demo once. Apply additive upgrades to existing demos too.
export async function setupDatabase(pool, { local = false } = {}) {
  const client = await pool.connect()
  try {
    const result = await client.query("SELECT to_regclass('app.show_seats') AS existing")
    const files = []
    if (result.rows[0].existing) {
      // A demo schedule lasts one day. Add fresh shows without moving old bookings.
      if (await needsSchedule(client)) files.push('schedule.sql')
    } else {
      if (local) files.push('local/identity.sql')
      files.push('migrations/001_catalog.sql', 'migrations/002_booking.sql', 'seed.sql', 'schedule.sql')
      if (local) files.push('local/booking.sql')
    }

    files.push('migrations/003_booking_outbox.sql')
    await client.query('BEGIN')
    for (const file of files) {
      const sql = await readFile(new URL('../../../database/' + file, import.meta.url), 'utf8')
      await client.query(sql)
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
