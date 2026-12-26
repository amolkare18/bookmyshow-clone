import pg from 'pg'

// A hosted container can receive the CA as a multiline environment variable.
// pg parses SSL query parameters after the options object, so remove the
// local certificate path and set verified TLS explicitly when using a PEM.
export function hostedPoolOptions({ DATABASE_URL, DATABASE_CA_CERT, VERCEL }) {
  const options = { connectionString: DATABASE_URL, max: VERCEL === '1' ? 2 : 5, connectionTimeoutMillis: 10000 }
  if (DATABASE_CA_CERT) {
    const url = new URL(DATABASE_URL)
    for (const key of ['ssl', 'sslmode', 'sslrootcert']) url.searchParams.delete(key)
    options.connectionString = url.toString()
    options.ssl = { ca: DATABASE_CA_CERT.trim().replaceAll('\\n', '\n'), rejectUnauthorized: true }
  }
  return options
}

export async function openDatabase({ attachOnly = false } = {}) {
  const connectionString = process.env.DATABASE_URL
  if (process.env.VERCEL === '1' && (!connectionString || !process.env.DATABASE_CA_CERT?.trim())) {
    throw new Error('Set DATABASE_URL and DATABASE_CA_CERT in Vercel project settings.')
  }
  if (!connectionString) {
    const { startLocal, connectLocal } = await import('./local.js')
    if (!attachOnly) return startLocal()
    const pool = await connectLocal()
    return { pool, close: () => pool.end() }
  }

  // Hosted databases are initialized only by the explicit db:setup command.
  const pool = new pg.Pool(hostedPoolOptions(process.env))
  return { pool, close: () => pool.end() }
}
