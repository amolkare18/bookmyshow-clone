import { openDatabase } from '../src/db/pool.js'
import { setupDatabase } from '../src/db/setup.js'

const db = await openDatabase()
try {
  if (process.env.DATABASE_URL) await setupDatabase(db.pool)
  const { rows } = await db.pool.query(`
    SELECT (SELECT count(*) FROM app.movies) AS movies,
           (SELECT count(*) FROM app.shows) AS shows,
           (SELECT count(*) FROM app.seats) AS chairs,
           (SELECT count(*) FROM app.show_seats) AS show_seats
  `)
  console.table(rows)
} finally {
  await db.close()
}
