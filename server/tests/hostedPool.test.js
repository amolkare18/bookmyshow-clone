import { test } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { hostedPoolOptions } from '../src/db/pool.js'

const DATABASE_URL = 'postgresql://user@db.example.test:6543/postgres?sslmode=verify-full&sslrootcert=.local/ca.crt'

test('a mounted certificate still works with the regular hosted database settings', () => {
  const options = hostedPoolOptions({ DATABASE_URL })
  assert.equal(options.connectionString, DATABASE_URL)
  assert.equal(options.max, 5)
})

test('Vercel uses the supplied CA instead of reading a Mac path and keeps TLS verification on', () => {
  for (const input of ['first\nsecond', 'first\\nsecond']) {
    const options = hostedPoolOptions({ DATABASE_URL, DATABASE_CA_CERT: input, VERCEL: '1' })
    const client = new pg.Client(options)
    assert.equal(options.max, 2)
    assert.equal(client.port, 6543)
    assert.equal(client.ssl.ca, 'first\nsecond')
    assert.equal(client.ssl.rejectUnauthorized, true)
  }
})
