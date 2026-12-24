const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function parseConfirmation(message) {
  let event
  try {
    event = JSON.parse(message.value)
  } catch {
    return null
  }
  if (event?.type !== 'BookingConfirmed' ||
      !Number.isInteger(event.bookingId) || event.bookingId < 1 || event.bookingId > 2147483647 ||
      message.key !== String(event.bookingId) ||
      typeof event.eventId !== 'string' || !uuid.test(event.eventId)) return null
  return event
}

export async function handleMessage(pool, message, print = console.log) {
  const event = parseConfirmation(message)
  if (!event) {
    // A bad record should not block later bookings in the same partition.
    console.warn('Skipping an invalid BookingConfirmed event.')
  } else {
    // The receipt is durable. Only one delivery can change NULL to a timestamp.
    const { rows: [receipt] } = await pool.query(`
      UPDATE app.booking_outbox AS o SET notified_at = now()
      FROM app.bookings AS b
      WHERE o.booking_id = $1 AND o.event_id = $2 AND o.notified_at IS NULL
        AND b.id = o.booking_id AND b.status = 'CONFIRMED'
      RETURNING b.id, b.seat_count
    `, [event.bookingId, event.eventId])
    if (receipt) {
      print(`[Mock notification] Booking #${receipt.id} confirmed. Tickets: ${receipt.seat_count}.`)
    }
  }
  // A database failure throws before this point. Kafka can deliver it again.
  await message.commit()
}
