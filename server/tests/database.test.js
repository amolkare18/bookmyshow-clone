import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createApp } from '../src/app.js'
import { configureAuth } from '../src/auth.js'
import { startLocal } from '../src/db/local.js'
import { refreshDemoSchedule, setupDatabase } from '../src/db/setup.js'

let directory, db, server, base, authServer, authUrl

// Substitute only the remote Supabase endpoint. The real SDK, middleware,
// Express routes and PostgreSQL queries run in every test.
const owner = '00000000-0000-4000-8000-000000000001'
const visitor = '00000000-0000-4000-8000-000000000002'
const publishableKey = 'sb_publishable_test'

function fakeAuth(req, res) {
  res.setHeader('Content-Type', 'application/json')
  const token = req.headers.authorization
  if (req.url !== '/auth/v1/user' || req.headers.apikey !== publishableKey) {
    res.writeHead(404).end('{}')
  } else if (token === 'Bearer unavailable') {
    res.writeHead(503).end('{}')
  } else if (token === 'Bearer owner' || token === 'Bearer visitor') {
    const id = token === 'Bearer owner' ? owner : visitor
    res.end(JSON.stringify({ id, email: id + '@example.test', user_metadata: { private: true } }))
  } else {
    res.writeHead(401).end('{"message":"Unauthorized"}')
  }
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'cinema-test-'))
  db = await startLocal(directory, 55433)
  authServer = createServer(fakeAuth).listen(0, '127.0.0.1')
  await once(authServer, 'listening')
  authUrl = 'http://127.0.0.1:' + authServer.address().port
  const supabase = configureAuth({ SUPABASE_URL: authUrl, SUPABASE_PUBLISHABLE_KEY: publishableKey })
  server = createApp(db.pool, supabase).listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port + '/api'
})

after(async () => {
  server?.close()
  authServer?.close()
  await db?.close()
  if (directory) await rm(directory, { recursive: true })
})

test('only the project URL and publishable key are returned to the browser', async () => {
  const config = await (await fetch(base + '/auth/config')).json()
  assert.deepEqual(config, { url: authUrl, publishableKey })
  assert.equal(configureAuth({}), null)
  assert.throws(() => configureAuth({ SUPABASE_URL: authUrl, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example' }))
  assert.throws(() => configureAuth({ SUPABASE_URL: 'http://example.org', SUPABASE_PUBLISHABLE_KEY: publishableKey }))
})

test('missing, malformed and rejected tokens cannot access the account', async () => {
  for (const authorization of ['', 'Basic owner', 'Bearer invalid']) {
    const res = await fetch(base + '/me', { headers: { authorization } })
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
})

test('each account only sees its own confirmed booking count', async () => {
  for (const [token, id, confirmedBookings] of [['owner', owner, 1], ['visitor', visitor, 0]]) {
    const res = await fetch(base + '/me?user_id=' + owner, {
      headers: { authorization: 'Bearer ' + token },
    })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { id, email: id + '@example.test', confirmedBookings })
  }
})

test('an Auth outage fails closed without disclosing a user', async () => {
  const res = await fetch(base + '/me', { headers: { authorization: 'Bearer unavailable' } })
  assert.equal(res.status, 503)
  assert.ok(!(await res.json()).id)
})

test('running setup again keeps the original 6 shows and 288 seat rows', async () => {
  // Emulate a pre-Kafka installation in this disposable database.
  await db.pool.query('DROP TABLE app.booking_outbox')
  await setupDatabase(db.pool, { local: true })
  await setupDatabase(db.pool, { local: true })
  assert.equal((await db.pool.query('SELECT * FROM app.booking_outbox')).rowCount, 0)
  const { rows } = await db.pool.query('SELECT show_id, count(*)::int AS seats FROM app.show_seats GROUP BY show_id')
  assert.equal(rows.length, 6)
  assert.ok(rows.every(row => row.seats === 48))
})

test('the same A1 is booked at 6 PM and free at 9 PM through the API', async () => {
  const shows = await (await fetch(base + '/shows')).json()
  const orbit = shows.filter(show => show.title === 'Orbit Nine')
  assert.equal(orbit.length, 2)
  const seats = await Promise.all(orbit.map(async show =>
    (await fetch(base + '/shows/' + show.id + '/seats')).json()
  ))
  const [first, second] = seats.map(list => list.find(s => s.row_label === 'A' && s.seat_number === 1))
  assert.equal(first.seat_id, second.seat_id)
  assert.equal(first.availability, 'BOOKED')
  assert.equal(second.availability, 'AVAILABLE')
  assert.ok(!('booking_id' in first))
})

test('reject malformed IDs and return 404 for missing shows', async () => {
  assert.equal((await fetch(base + '/shows/abc/seats')).status, 400)
  assert.equal((await fetch(base + '/shows/999/seats')).status, 404)
})

test('a ticket cannot be issued twice for the same chair at one show', async () => {
  await assert.rejects(db.pool.query(`
    INSERT INTO app.tickets (booking_id, show_id, seat_id)
    SELECT booking_id, show_id, seat_id FROM app.tickets LIMIT 1
  `), { code: '23505' })
})

test('a seat from another screen fails the composite foreign key', async () => {
  await assert.rejects(db.pool.query(`
    INSERT INTO app.show_seats (show_id, seat_id, screen_id, price_paise)
    SELECT sh.id, s.id, sh.screen_id, 20000
    FROM app.shows sh JOIN app.seats s ON s.screen_id <> sh.screen_id LIMIT 1
  `), { code: '23503' })
})

test('a held seat becomes available after expiry without a cleanup job', async () => {
  const client = await db.pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [seat] } = await client.query(`
      SELECT show_id, seat_id, price_paise FROM app.show_seats WHERE booking_id IS NULL LIMIT 1
    `)
    const { rows: [hold] } = await client.query(`
      INSERT INTO app.bookings (user_id, show_id, seat_count, total_paise, created_at, expires_at)
      SELECT id, $1, 1, $2, now() - interval '4 minutes', now() + interval '1 minute'
      FROM auth.users RETURNING id
    `, [seat.show_id, seat.price_paise])
    await client.query('UPDATE app.show_seats SET booking_id = $1 WHERE show_id = $2 AND seat_id = $3',
      [hold.id, seat.show_id, seat.seat_id])
    const availability = async () => {
      const { rows } = await client.query(
        'SELECT availability FROM app.seat_availability WHERE show_id = $1 AND seat_id = $2',
        [seat.show_id, seat.seat_id])
      return rows[0].availability
    }
    assert.equal(await availability(), 'HELD')
    await client.query("UPDATE app.bookings SET expires_at = now() - interval '1 second' WHERE id = $1", [hold.id])
    assert.equal(await availability(), 'AVAILABLE')
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

test('case-insensitive partial title search returns both showtimes in order', async () => {
  const response = await fetch(base + '/shows?title=%20BiT%20')
  assert.equal(response.status, 200)
  const shows = await response.json()
  assert.deepEqual(shows.map(show => show.title), ['Orbit Nine', 'Orbit Nine'])
  assert.ok(shows[0].starts_at < shows[1].starts_at)
  assert.equal(shows[0].movie_id, shows[1].movie_id)
  assert.notEqual(shows[0].id, shows[1].id)
  assert.ok(!('seats' in shows[0]))
})

test('blank search browses all shows, absent titles and wildcard characters return no hits', async () => {
  const shows = await (await fetch(base + '/shows?title=++')).json()
  assert.equal(shows.length, 6)
  assert.ok(shows.every((s, i) => !i || s.starts_at >= shows[i - 1].starts_at))
  for (const title of ['missing', '%', '_', '!', "O'Brien"]) {
    const result = await fetch(base + '/shows?title=' + encodeURIComponent(title))
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), [])
  }
})

test('invalid search and detail parameters return 400', async () => {
  for (const suffix of ['?title=a&title=b', '?title=%00', '?title=' + 'x'.repeat(101),
    '/0', '/1.2', '/abc', '/2147483648']) {
    assert.equal((await fetch(base + '/shows' + suffix)).status, 400)
  }
  assert.equal((await fetch(base + '/shows/999')).status, 404)
})

test('one show returns its movie, venue, prices and seats without customer information', async () => {
  const [first, later] = await (await fetch(base + '/shows?title=orbit+nine')).json()
  const details = await (await fetch(base + '/shows/' + first.id)).json()
  const { synopsis, seats, ...summary } = details
  assert.deepEqual(summary, first)
  assert.match(synopsis, /moon/)
  assert.equal(summary.cinema_name, 'Regal Cinemas')
  assert.equal(summary.screen_name, 'Screen 1')
  assert.equal(summary.duration_minutes, 134)
  assert.equal(summary.language, 'English')
  assert.equal(seats.length, 48)
  assert.deepEqual([...new Set(seats.map(s => s.price_paise))], [20000, 30000])
  assert.equal(seats[0].availability, 'BOOKED')
  assert.ok(seats.every(s => !('booking_id' in s) && !('user_id' in s)))
  const other = await (await fetch(base + '/shows/' + later.id)).json()
  assert.equal(other.seats[0].availability, 'AVAILABLE')
})

test('a past screening is excluded from search and upcoming show details', async () => {
  const { rows: [past] } = await db.pool.query(`
    INSERT INTO app.shows (movie_id, screen_id, language, starts_at)
    SELECT movie_id, screen_id, language, now() - interval '1 hour'
    FROM app.shows LIMIT 1 RETURNING id
  `)
  try {
    const shows = await (await fetch(base + '/shows')).json()
    assert.equal(shows.length, 6)
    assert.equal((await fetch(base + '/shows/' + past.id)).status, 404)
  } finally {
    await db.pool.query('DELETE FROM app.shows WHERE id = $1', [past.id])
  }
})

test('setup replenishes an expired demo without moving tickets or duplicating the schedule', async () => {
  await db.pool.query("UPDATE app.shows SET starts_at = starts_at - interval '3 days'")
  assert.deepEqual(await (await fetch(base + '/shows')).json(), [])
  await setupDatabase(db.pool, { local: true })
  await setupDatabase(db.pool, { local: true })
  const upcoming = await (await fetch(base + '/shows')).json()
  assert.equal(upcoming.length, 6)
  const { rows } = await db.pool.query(`
    SELECT count(*)::int AS available FROM app.seat_availability a
    JOIN app.shows sh ON sh.id = a.show_id
    WHERE sh.starts_at > now() AND a.availability = 'AVAILABLE'
  `)
  assert.equal(rows[0].available, 288)
  const tickets = await db.pool.query(`
    SELECT t.id FROM app.tickets t JOIN app.shows s ON t.show_id = s.id
    WHERE s.starts_at < now()
  `)
  assert.equal(tickets.rowCount, 2)
})

test('concurrent demo startups add just one new schedule and preserve existing tickets', async () => {
  const original = await db.pool.query('SELECT * FROM app.tickets ORDER BY id')
  const count = await db.pool.query('SELECT id FROM app.shows')
  await refreshDemoSchedule(db.pool)
  assert.equal((await db.pool.query('SELECT id FROM app.shows')).rowCount, count.rowCount)
  await db.pool.query("UPDATE app.shows SET starts_at = starts_at - interval '7 days' WHERE starts_at > now()")
  await Promise.all([refreshDemoSchedule(db.pool), refreshDemoSchedule(db.pool)])
  const { rows } = await db.pool.query(`
    SELECT sh.id, count(*)::int AS seats FROM app.shows sh
    JOIN app.show_seats ss ON ss.show_id = sh.id
    WHERE sh.starts_at > now() GROUP BY sh.id
  `)
  assert.equal(rows.length, 6)
  assert.ok(rows.every(show => show.seats === 48))
  assert.deepEqual((await db.pool.query('SELECT * FROM app.tickets ORDER BY id')).rows, original.rows)
})
