import pg from 'pg'

export async function openDatabase() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    const { startLocal } = await import('./local.js')
    return startLocal()
  }

  // Hosted databases are initialized only by the explicit db:setup command.
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10000 })
  return { pool, close: () => pool.end() }
}
