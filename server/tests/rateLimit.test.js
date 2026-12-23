import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../src/app.js'

async function start(t, policies = {}) {
  const calls = { auth: 0, query: 0, connect: 0 }
  const pool = {
    async query(sql) {
      calls.query++
      return { rows: sql.includes('AS confirmed') ? [{ confirmed: 0 }] : [] }
    },
    async connect() {
      calls.connect++
      throw new Error('Rejected requests must never start a booking transaction')
    },
  }
  const supabase = {
    auth: {
      async getUser(token) {
        calls.auth++
        const id = { alice: 'alice-id', 'alice-refreshed': 'alice-id', bob: 'bob-id' }[token]
        return { data: { user: id ? { id } : null } }
      },
    },
  }
  const app = createApp(pool, supabase, policies)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  const base = 'http://127.0.0.1:' + server.address().port
  async function request(path, { token, method = 'GET', body, headers = {} } = {}) {
    return fetch(base + path, {
      method,
      headers: {
        ...token ? { Authorization: 'Bearer ' + token } : {},
        ...body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  }
  return { calls, request }
}

test('IP budget spans routes and blocks before Auth or database work', async t => {
  const { request, calls } = await start(t, { api: { limit: 2 } })
  const first = await request('/api/shows')
  assert.equal(first.status, 200)
  assert.match(first.headers.get('ratelimit'), /"api"/)
  assert.match(first.headers.get('ratelimit-policy'), /q=2;\s*w=60/)
  assert.equal(first.headers.get('x-ratelimit-limit'), null)
  assert.equal(first.headers.get('retry-after'), null)
  assert.equal((await request('/api/me', { token: 'alice' })).status, 200)

  const blocked = await request('/api/bookings', {
    token: 'alice', method: 'POST', body: { showId: 1, seatIds: [1] },
  })
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers.get('cache-control'), 'no-store')
  const retry = Number(blocked.headers.get('retry-after'))
  const body = await blocked.json()
  assert.ok(retry > 0 && retry <= 60)
  assert.equal(body.retryAfterSeconds, retry)
  assert.match(body.error, /Too many API requests.*Try again in/)
  assert.deepEqual(calls, { query: 2, auth: 1, connect: 0 })
})

test('changing X-Forwarded-For does not create a fresh IP budget', async t => {
  const { request, calls } = await start(t, { api: { limit: 1 } })
  assert.equal((await request('/api/shows')).status, 200)
  for (const address of ['203.0.113.10', '203.0.113.11']) {
    const response = await request('/api/me', {
      token: 'bob', headers: { 'X-Forwarded-For': address },
    })
    assert.equal(response.status, 429)
  }
  assert.deepEqual(calls, { query: 1, auth: 0, connect: 0 })
})

test('booking changes share a verified-user budget across tokens and paths', async t => {
  const { request, calls } = await start(t, { bookingWrites: { limit: 2 } })
  // A missing or invalid token is refused before a user counter can be used.
  assert.equal((await request('/api/bookings', { method: 'POST', body: {} })).status, 401)
  assert.equal((await request('/api/bookings', { method: 'POST', token: 'invalid', body: {} })).status, 401)

  const first = await request('/api/bookings', { token: 'alice', method: 'POST', body: {} })
  assert.equal(first.status, 400)
  assert.match(first.headers.get('ratelimit'), /"api"/)
  assert.match(first.headers.get('ratelimit'), /"booking-writes"/)

  assert.equal((await request('/api/bookings/1/mock-payment', {
    token: 'alice-refreshed', method: 'POST', body: { outcome: 'invalid' },
  })).status, 400)
  const blocked = await request('/api/bookings/1/hold', { token: 'alice', method: 'DELETE' })
  assert.equal(blocked.status, 429)
  assert.match((await blocked.json()).error, /Too many booking changes/)

  // Bob has a different verified ID, even on this same IP.
  assert.equal((await request('/api/bookings', { token: 'bob', method: 'POST', body: {} })).status, 400)
  // Reads remain possible when Alice's write allowance is exhausted.
  assert.equal((await request('/api/me/bookings', { token: 'alice' })).status, 200)
  assert.equal((await request('/api/bookings/1', { token: 'alice' })).status, 404)
  assert.equal((await request('/api/shows')).status, 200)
  assert.equal(calls.connect, 0)
})

test('many simultaneous attempts cannot exceed one user budget', async t => {
  const { request, calls } = await start(t, { bookingWrites: { limit: 3 } })
  const results = await Promise.all(Array.from({ length: 12 }, () =>
    request('/api/bookings', { token: 'alice', method: 'POST', body: {} }),
  ))
  assert.equal(results.filter(r => r.status === 400).length, 3)
  assert.equal(results.filter(r => r.status === 429).length, 9)
  assert.equal(calls.connect, 0)
})

test('requests become eligible when a short test window expires', async t => {
  const { request } = await start(t, { api: { limit: 1, windowMs: 150 } })
  assert.equal((await request('/api/shows')).status, 200)
  const blocked = await request('/api/shows')
  assert.equal(blocked.status, 429)
  const startedAt = Date.now()
  let status = blocked.status
  while (status === 429 && Date.now() - startedAt < 3000) {
    await delay(25)
    status = (await request('/api/shows')).status
  }
  assert.equal(status, 200)
})
