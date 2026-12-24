import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { handleMessage } from '../src/notifications/consumer.js'

test('a database failure leaves the Kafka offset uncommitted', async () => {
  const event = { type: 'BookingConfirmed', bookingId: 12, eventId: randomUUID() }
  let committed = false
  const message = { key: '12', value: JSON.stringify(event), commit: () => { committed = true } }
  const pool = { query: async () => { throw new Error('Database unavailable') } }
  await assert.rejects(handleMessage(pool, message, assert.fail), /Database unavailable/)
  assert.equal(committed, false)
})

test('bad JSON and mismatched booking keys are skipped without touching the database', async () => {
  const pool = { query: assert.fail }
  const event = { type: 'BookingConfirmed', bookingId: 12, eventId: randomUUID() }
  for (const value of ['{', JSON.stringify(event)]) {
    let committed = false
    await handleMessage(pool, { key: '99', value, commit: () => { committed = true } }, assert.fail)
    assert.equal(committed, true)
  }
})
