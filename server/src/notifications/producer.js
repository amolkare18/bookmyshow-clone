import { ProduceAcks } from '@platformatic/kafka'

// One relay for this demo. A crash after send can cause a duplicate, so each
// retry carries the same event ID. No database lock is held while Kafka responds.
export async function publishPending(pool, producer, topic) {
  const { rows } = await pool.query(`
    SELECT booking_id, event_id FROM app.booking_outbox
    WHERE published_at IS NULL ORDER BY created_at, booking_id LIMIT 20
  `)
  if (!rows.length) return 0

  const messages = rows.map(({ booking_id: bookingId, event_id: eventId }) => ({
    topic,
    key: String(bookingId),
    value: JSON.stringify({ type: 'BookingConfirmed', eventId, bookingId }),
  }))
  await producer.send({ messages, acks: ProduceAcks.ALL })
  await pool.query(`
    UPDATE app.booking_outbox SET published_at = now()
    WHERE event_id = ANY($1::uuid[]) AND published_at IS NULL
  `, [rows.map(row => row.event_id)])
  return rows.length
}
