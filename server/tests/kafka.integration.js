import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Admin } from '@platformatic/kafka'
import { startLocal } from '../src/db/local.js'
import { finishBooking, holdSeats } from '../src/modules/bookings/service.js'
import { broker, createConsumer, createProducer, ensureTopic, subscribe } from '../src/notifications/kafka.js'
import { publishPending } from '../src/notifications/producer.js'
import { handleMessage } from '../src/notifications/consumer.js'

test('a retried Kafka publication produces one mock notification across consumer restarts',
  { timeout: 30000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'booking-kafka-'))
    const db = await startLocal(directory, 55436)
    const topic = 'bookmyshow-test-' + randomUUID()
    const admin = new Admin({ ...broker, clientId: 'booking-test' })
    const producer = createProducer()
    let consumer
    let created = false
    t.after(async () => {
      try {
        await consumer?.close(true)
        await producer.close()
        if (created) await admin.deleteTopics({ topics: [topic] })
      } finally {
        await admin.close()
        await db.close()
        await rm(directory, { recursive: true })
      }
    })

    // Only the disposable database and a unique local topic are used.
    await ensureTopic(topic)
    created = true
    const user = '00000000-0000-4000-8000-000000000001'
    const { rows: [seat] } = await db.pool.query(
      'SELECT show_id, seat_id FROM app.show_seats WHERE booking_id IS NULL LIMIT 1',
    )
    const booking = await holdSeats(db.pool, user, seat.show_id, [seat.seat_id])
    assert.equal(await publishPending(db.pool, producer, topic), 0)
    await finishBooking(db.pool, user, booking.id, 'success')
    const event = async () => (await db.pool.query('SELECT * FROM app.booking_outbox')).rows[0]

    // Kafka saved the message, but the producer lost the acknowledgement.
    const interrupted = {
      async send(batch) {
        await producer.send(batch)
        throw new Error('Acknowledgement lost')
      },
    }
    await assert.rejects(publishPending(db.pool, interrupted, topic), /Acknowledgement lost/)
    assert.equal((await event()).published_at, null)
    assert.equal(await publishPending(db.pool, producer, topic), 1)
    assert.equal(await publishPending(db.pool, producer, topic), 0)
    assert.ok((await event()).published_at)
    assert.equal((await event()).notified_at, null)

    // Start late, process one record and restart from the committed position.
    const printed = []
    for (const offset of [0n, 1n]) {
      consumer = createConsumer(topic)
      const stream = await subscribe(consumer, topic)
      const { value: message } = await stream[Symbol.asyncIterator]().next()
      assert.equal(message.offset, offset)
      assert.deepEqual(JSON.parse(message.value), {
        type: 'BookingConfirmed', eventId: (await event()).event_id, bookingId: booking.id,
      })
      await handleMessage(db.pool, message, line => printed.push(line))
      assert.ok((await event()).notified_at)
      assert.equal(printed.length, 1)
      await stream.close()
      await consumer.close()
      consumer = null
    }
    assert.match(printed[0], new RegExp('Booking #' + booking.id + ' confirmed'))
    console.log(printed[0])
  })
