import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import { setupDatabase } from './setup.js'

const localDirectory = fileURLToPath(new URL('../../.local/', import.meta.url))

function localPool(password, port) {
  return new pg.Pool({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres', password })
}

// A worker can share the local API's database without starting a second server.
export async function connectLocal() {
  const password = await readFile(join(localDirectory, 'password'), 'utf8')
  return localPool(password, 55432)
}

// A real PostgreSQL server, available only on this computer. Tests use their own
// temporary directory and port so they never touch development or Supabase data.
export async function startLocal(directory = localDirectory, port = 55432) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const keyFile = join(directory, 'password')
  if (!existsSync(keyFile)) {
    await writeFile(keyFile, randomBytes(24).toString('hex'), { mode: 0o600, flag: 'wx' })
  }
  const password = await readFile(keyFile, 'utf8')
  const databaseDir = join(directory, 'postgres')
  const postgres = new EmbeddedPostgres({
    databaseDir, port, user: 'postgres', password,
    authMethod: 'scram-sha-256',
    autoRehydrateSymlinks: true,
    postgresFlags: ['-h', '127.0.0.1', '-k', ''],
    onLog: message => { if (/FATAL|PANIC/.test(message)) console.error(message) },
  })
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await postgres.initialise()
  await postgres.start()

  const pool = localPool(password, port)
  const close = async () => {
    await pool.end()
    await postgres.stop()
  }
  try {
    await setupDatabase(pool, { local: true })
    return { pool, close }
  } catch (error) {
    await close()
    throw error
  }
}
