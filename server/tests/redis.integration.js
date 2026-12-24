import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { connectRedis, redisPolicies } from '../src/middleware/redis.js'
import { start } from './rateLimitServer.js'

// Two HTTP servers with independent connections. Only their Redis keys match.
// Each test has its own expiring keys and never clears the shared database.
async function pair(t, overrides = {}) {
  const prefix = 'bookmyshow:test:' + randomUUID() + ':'
  async function instance() {
    const client = await connectRedis('redis://127.0.0.1:6380')
    t.after(() => { if (client.isOpen) client.destroy() })
    const policies = redisPolicies(client, prefix)
    Object.assign(policies.api, overrides.api)
    Object.assign(policies.bookingWrites, overrides.bookingWrites)
    return { client, ...await start(t, policies) }
  }
  return [await instance(), await instance()]
}

test('one IP allowance covers concurrent requests on both servers', async t => {
  const servers = await pair(t, { api: { limit: 3 } })
  const responses = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    servers[i % 2].request('/api/shows'),
  ))
  assert.equal(responses.filter(r => r.status === 200).length, 3)
  const blocked = responses.filter(r => r.status === 429)
  assert.equal(blocked.length, 9)
  assert.ok(Number(blocked[0].headers.get('retry-after')) > 0)
  assert.equal(servers[0].calls.query + servers[1].calls.query, 3)
})

test('a refreshed token on another server uses the same user allowance', async t => {
  const [a, b] = await pair(t, { bookingWrites: { limit: 1 } })
  // Invalid input reaches validation (400) only if the limiter allows it.
  const write = { method: 'POST', token: 'alice', body: {} }
  assert.equal((await a.request('/api/bookings', write)).status, 400)
  const blocked = await b.request('/api/bookings/1/hold', {
    method: 'DELETE', token: 'alice-refreshed',
  })
  assert.equal(blocked.status, 429)
  assert.match((await blocked.json()).error, /Too many booking changes/)
  assert.equal((await b.request('/api/bookings', { ...write, token: 'bob' })).status, 400)
  assert.equal((await b.request('/api/me/bookings', { token: 'alice' })).status, 200)
  assert.equal(b.calls.connect, 0)
})

test('blocked requests do not extend the Redis window', async t => {
  const [a, b] = await pair(t, { api: { limit: 1, windowMs: 300 } })
  assert.equal((await a.request('/api/shows')).status, 200)
  let status = (await b.request('/api/shows')).status
  assert.equal(status, 429)
  const deadline = Date.now() + 3000
  while (status === 429 && Date.now() < deadline) {
    await delay(40)
    status = (await b.request('/api/shows')).status
  }
  assert.equal(status, 200)
})

test('a lost Redis connection returns 503 before auth or SQL', async t => {
  const [a, b] = await pair(t, { api: { limit: 1 } })
  assert.equal((await a.request('/api/shows')).status, 200)
  a.client.destroy()
  const unavailable = await a.request('/api/me', { token: 'alice' })
  assert.equal(unavailable.status, 503)
  assert.match((await unavailable.json()).error, /Cannot check request limits/)
  assert.deepEqual(a.calls, { auth: 0, query: 1, connect: 0 })
  assert.equal((await b.request('/api/shows')).status, 429)
})
