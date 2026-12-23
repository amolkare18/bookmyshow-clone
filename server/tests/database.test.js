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
import { setupDatabase } from '../src/db/setup.js'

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
  await setupDatabase(db.pool, { local: true })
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
