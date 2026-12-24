import pg from 'pg'

export async function openDatabase({ attachOnly = false } = {}) {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    const { startLocal, connectLocal } = await import('./local.js')
    if (!attachOnly) return startLocal()
    const pool = await connectLocal()
    return { pool, close: () => pool.end() }
  }

  // Hosted databases are initialized only by the explicit db:setup command.
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10000 })
  return { pool, close: () => pool.end() }
}
