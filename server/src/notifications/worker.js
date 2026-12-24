import { setTimeout as delay } from 'node:timers/promises'
import { openDatabase } from '../db/pool.js'
import { bookingTopic, ensureTopic, createProducer, createConsumer, subscribe } from './kafka.js'
import { publishPending } from './producer.js'
import { handleMessage } from './consumer.js'

let stopping = false
let activeStream
function stop() {
  stopping = true
  activeStream?.close().catch(() => {})
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

async function relay(pool, producer) {
  while (!stopping) {
    try {
      const count = await publishPending(pool, producer, bookingTopic)
      if (count) console.log('Published BookingConfirmed events:', count)
    } catch (error) {
      console.error('Publish failed. Will retry pending events.', error.code)
    }
    await delay(2000)
  }
}

async function consume(pool) {
  while (!stopping) {
    const consumer = createConsumer(bookingTopic)
    try {
      activeStream = await subscribe(consumer, bookingTopic)
      if (stopping) break
      console.log('Listening for booking confirmations.')
      for await (const message of activeStream) {
        await handleMessage(pool, message)
      }
    } catch (error) {
      if (!stopping) console.error('Consumer interrupted. Will resume from Kafka.', error.code)
    } finally {
      activeStream = null
      await consumer.close(true)
    }
    if (!stopping) await delay(2000)
  }
}

const producer = createProducer()
let db
try {
  // npm run dev owns the embedded PostgreSQL process in local guest mode.
  db = await openDatabase({ attachOnly: true })
  db.pool.on('error', () => console.error('Notification database connection lost.'))
  await db.pool.query('SELECT 1 FROM app.booking_outbox LIMIT 1')
  await ensureTopic(bookingTopic)
  // Independent loops in one background process keep the demo easy to run.
  await Promise.all([relay(db.pool, producer), consume(db.pool)])
} catch (error) {
  stopping = true
  console.error('Check the database setup and start the API and Kafka before the worker.', error.code)
  process.exitCode = 1
} finally {
  await producer.close()
  await db?.close()
}
