import { readFile } from 'node:fs/promises'

// Install the original demo once. Apply additive upgrades to existing demos too.
export async function setupDatabase(pool, { local = false } = {}) {
  const client = await pool.connect()
  try {
    const result = await client.query("SELECT to_regclass('app.show_seats') AS existing")
    const files = []
    if (result.rows[0].existing) {
      const upcoming = await client.query('SELECT 1 FROM app.shows WHERE starts_at > now() LIMIT 1')
      // A demo schedule lasts one day. Add fresh shows without moving old bookings.
      if (!upcoming.rowCount) files.push('schedule.sql')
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
