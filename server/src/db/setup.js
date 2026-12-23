import { readFile } from 'node:fs/promises'

// Install the initial schema and sample data once, using one connection throughout.
export async function setupDatabase(pool, { local = false } = {}) {
  const client = await pool.connect()
  try {
    const result = await client.query("SELECT to_regclass('app.show_seats') AS existing")
    if (result.rows[0].existing) return

    const files = ['migrations/001_catalog.sql', 'migrations/002_booking.sql', 'seed.sql']
    if (local) {
      files.unshift('local/identity.sql')
      files.push('local/booking.sql')
    }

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
