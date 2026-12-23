import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../src/app.js'
import { startLocal } from '../src/db/local.js'

let db, directory, server, base, show, other, seats
const users = {
  alice: '00000000-0000-4000-8000-000000000002',
  bob: '00000000-0000-4000-8000-000000000003',
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'booking-test-'))
  db = await startLocal(directory, 55435)
  await db.pool.query('INSERT INTO auth.users VALUES ($1), ($2)', Object.values(users))
  // Only the identity provider is simulated. Each request uses the real pg pool.
  const auth = { getUser: async token => ({ data: { user: { id: users[token] } } }) }
  server = createApp(db.pool, { auth }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port + '/api'
  const shows = await (await fetch(base + '/shows?title=Sunday')).json()
  ;[show, other] = shows.map(s => s.id)
  seats = (await (await fetch(base + '/shows/' + show + '/seats')).json()).map(s => s.seat_id)
})

after(async () => {
  server?.close()
  await db?.close()
  if (directory) await rm(directory, { recursive: true })
})

async function request(user, path, body, method = body ? 'POST' : 'GET') {
  const headers = { 'Content-Type': 'application/json' }
  if (user) headers.Authorization = 'Bearer ' + user
  const res = await fetch(base + path, { method, headers, body: JSON.stringify(body) })
  return { status: res.status, data: await res.json() }
}
const hold = (user, seatIds, showId = show) => request(user, '/bookings', { showId, seatIds })
const pay = (user, id, outcome = 'success') => request(user, '/bookings/' + id + '/mock-payment', { outcome })
const release = (user, id) => request(user, '/bookings/' + id + '/hold', undefined, 'DELETE')

test('authentication, input validation and screen membership are required', async () => {
  assert.equal((await hold(null, [seats[0]])).status, 401)
  for (const ids of [[], [seats[0], seats[0]], [-1], ['1'], null, [seats[0], 999999]]) {
    assert.equal((await hold('alice', ids)).status, 400)
  }
  const [anotherRoom] = (await request(null, '/shows?title=Monsoon')).data
  assert.equal((await hold('bob', [seats[0]], anotherRoom.id)).status, 400)
  assert.equal((await hold('alice', [seats[0]], 'bad')).status, 400)
  assert.equal((await request('bob', '/bookings/xyz')).status, 400)
})

test('two real connections race for A1 while the same chair at another show remains independent', async () => {
  // Gate both competitors behind a third connection. Verify that both are
  // actually waiting on locks before opening the gate, rather than relying on timing.
  const gate = await db.pool.connect()
  let racers
  try {
    await gate.query('BEGIN')
    await gate.query('SELECT 1 FROM app.show_seats WHERE show_id=$1 AND seat_id=$2 FOR UPDATE', [show, seats[0]])
    racers = Promise.all([hold('alice', [seats[0]]), hold('bob', [seats[0]])])
    const deadline = Date.now() + 5000
    let waiting = 0
    while (waiting < 2 && Date.now() < deadline) {
      await delay(10)
      const result = await db.pool.query(`
        SELECT pid FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query LIKE '%app.show_seats%FOR UPDATE%'
      `)
      waiting = result.rowCount
    }
    assert.equal(waiting, 2)
    assert.equal((await hold('alice', [seats[0]], other)).status, 201)
  } finally {
    await gate.query('ROLLBACK')
    gate.release()
  }
  const results = await racers
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
  const { rows } = await db.pool.query('SELECT id FROM app.bookings WHERE show_id = $1', [show])
  assert.equal(rows.length, 1)
  const conflict = await hold('bob', [seats[1], seats[0]])
  assert.equal(conflict.status, 409)
  assert.equal((await hold('alice', [seats[1]])).status, 201)
})

test('opposite-order overlapping selections reserve one complete group without a deadlock', async () => {
  const results = await Promise.all([
    hold('alice', [seats[2], seats[3], seats[4]]),
    hold('bob', [seats[5], seats[3], seats[2]]),
  ])
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
  const map = (await request(null, '/shows/' + show + '/seats')).data
  assert.equal(map.slice(2, 6).filter(s => s.availability === 'HELD').length, 3)
})

test('server prices, owner-only access and concurrent confirmation retries', async () => {
  const { data, status } = await request('alice', '/bookings', {
    showId: show, seatIds: [seats[6], seats[36]], userId: users.bob, total_paise: 1,
  })
  assert.equal(status, 201)
  assert.equal(data.total_paise, 50000)
  assert.equal(data.status, 'PENDING')
  const duration = Date.parse(data.expires_at) - Date.parse(data.server_time)
  assert.ok(duration <= 300000 && duration > 295000)
  assert.equal((await request('bob', '/bookings/' + data.id)).status, 404)
  assert.equal((await pay('bob', data.id)).status, 404)
  assert.equal((await release('bob', data.id)).status, 404)
  assert.equal((await pay('alice', data.id, 'invalid')).status, 400)
  const results = await Promise.all([pay('alice', data.id), pay('alice', data.id)])
  for (const result of results) {
    assert.equal(result.status, 200)
    assert.equal(result.data.status, 'CONFIRMED')
    assert.ok(result.data.seats.every(s => s.ticket_id))
  }
  assert.deepEqual(results[0].data.seats, results[1].data.seats)
  assert.equal((await db.pool.query('SELECT id FROM app.payments WHERE booking_id=$1', [data.id])).rowCount, 1)
  assert.equal((await db.pool.query('SELECT id FROM app.tickets WHERE booking_id=$1', [data.id])).rowCount, 2)
  assert.equal((await hold('bob', [seats[6]])).status, 409)
  assert.equal((await request('alice', '/bookings/' + data.id)).data.status, 'CONFIRMED')
  assert.ok((await request('alice', '/me/bookings')).data.some(b => b.id === data.id))
  assert.ok(!(await request('bob', '/me/bookings')).data.some(b => b.id === data.id))
})

test('failure and voluntary release free chairs for another user', async () => {
  const first = await hold('alice', [seats[7]])
  assert.equal((await pay('alice', first.data.id, 'failure')).data.status, 'FAILED')
  const second = await hold('bob', [seats[7]])
  assert.equal(second.status, 201)
  assert.equal((await release('bob', second.data.id)).data.status, 'EXPIRED')
  assert.equal((await pay('bob', second.data.id)).status, 409)
  assert.equal((await hold('alice', [seats[7]])).status, 201)
})

test('an expired owner cannot reclaim a chair after reassignment', async () => {
  const first = await hold('alice', [seats[8], seats[9]])
  await db.pool.query(`
    UPDATE app.bookings SET created_at=now()-interval '6 minutes', expires_at=now()-interval '1 minute'
    WHERE id=$1`, [first.data.id])
  const second = await hold('bob', [seats[8]])
  assert.equal(second.status, 201)
  assert.equal((await pay('alice', first.data.id)).status, 409)
  assert.equal((await request('alice', '/bookings/' + first.data.id)).data.status, 'EXPIRED')
  assert.equal((await pay('bob', second.data.id)).data.status, 'CONFIRMED')
  assert.equal((await hold('bob', [seats[9]])).status, 201)
})

test('holds end by showtime and a started show cannot be booked', async () => {
  const { rows: [soon] } = await db.pool.query("UPDATE app.shows SET starts_at=now()+interval '2 minutes' WHERE id=$1 RETURNING starts_at", [other])
  const holdResult = await hold('alice', [seats[10]], other)
  assert.equal(holdResult.data.expires_at, soon.starts_at.toISOString())
  await db.pool.query("UPDATE app.shows SET starts_at=now()-interval '1 minute' WHERE id=$1", [other])
  assert.equal((await pay('alice', holdResult.data.id)).status, 409)
  assert.equal((await hold('bob', [seats[11]], other)).status, 409)
})
