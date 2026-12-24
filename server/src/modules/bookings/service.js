import { transaction } from '../../db/transaction.js'

export class BookingError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// A single owner-scoped read supports checkout recovery and the account screen.
export async function bookings(db, userId, id = null) {
  const { rows } = await db.query(`
    SELECT b.id, b.show_id, b.total_paise, b.expires_at, statement_timestamp() AS server_time,
           CASE WHEN b.status = 'PENDING' AND b.expires_at <= statement_timestamp()
                THEN 'EXPIRED' ELSE b.status END AS status,
           m.title, sh.starts_at, sc.cinema_name, sc.screen_name,
           coalesce((
             SELECT json_agg(json_build_object(
               'id', s.id, 'label', s.row_label || s.seat_number, 'ticket_id', t.id
             ) ORDER BY s.row_label, s.seat_number)
             FROM app.show_seats ss
             JOIN app.seats s ON s.id = ss.seat_id
             LEFT JOIN app.tickets t ON t.show_id = ss.show_id AND t.seat_id = ss.seat_id
             WHERE ss.booking_id = b.id
               AND (b.status = 'CONFIRMED' OR b.expires_at > statement_timestamp())
           ), '[]') AS seats
    FROM app.bookings b
    JOIN app.shows sh ON sh.id = b.show_id
    JOIN app.movies m ON m.id = sh.movie_id
    JOIN app.screens sc ON sc.id = sh.screen_id
    WHERE b.user_id = $1 AND CASE WHEN $2::int IS NOT NULL THEN b.id = $2
      ELSE b.status = 'CONFIRMED' OR (b.status = 'PENDING' AND b.expires_at > statement_timestamp()) END
    ORDER BY b.created_at DESC, b.id DESC
  `, [userId, id])
  return rows
}

export async function holdSeats(pool, userId, showId, seatIds) {
  return transaction(pool, async db => {
    // Always visit the chairs in the same order, even for requests [B2,B1] and [B1,B2].
    const locked = await db.query(`
      SELECT seat_id, price_paise
      FROM app.show_seats
      WHERE show_id = $1 AND seat_id = ANY($2::int[])
      ORDER BY seat_id FOR UPDATE
    `, [showId, seatIds])
    if (locked.rowCount !== seatIds.length) {
      throw new BookingError(400, 'Choose seats belonging to this show.')
    }

    // A competing transaction may have committed while we waited. A new
    // statement at READ COMMITTED sees its booking and the current DB time.
    const taken = await db.query(`
      SELECT seat_id FROM app.seat_availability
      WHERE show_id = $1 AND seat_id = ANY($2::int[]) AND availability <> 'AVAILABLE'
    `, [showId, seatIds])
    if (taken.rowCount) throw new BookingError(409, 'Some seats are no longer available. Please choose again.')

    const total = locked.rows.reduce((sum, seat) => sum + seat.price_paise, 0)
    const { rows: [booking] } = await db.query(`
      INSERT INTO app.bookings (user_id, show_id, seat_count, total_paise, created_at, expires_at)
      SELECT $1, id, $3, $4, statement_timestamp(),
             least(starts_at, statement_timestamp() + interval '5 minutes')
      FROM app.shows WHERE id = $2 AND starts_at > statement_timestamp()
      RETURNING id
    `, [userId, showId, seatIds.length, total])
    if (!booking) throw new BookingError(409, 'This show has already started.')

    await db.query(`
      UPDATE app.show_seats SET booking_id = $3
      WHERE show_id = $1 AND seat_id = ANY($2::int[])
    `, [showId, seatIds, booking.id])
    return (await bookings(db, userId, booking.id))[0]
  })
}

export async function finishBooking(pool, userId, id, outcome) {
  return transaction(pool, async db => {
    // Serialize repeated clicks on the same booking, including a concurrent release.
    const { rows: [booking] } = await db.query(`
      SELECT status, seat_count, total_paise FROM app.bookings
      WHERE id = $1 AND user_id = $2 FOR UPDATE
    `, [id, userId])
    if (!booking) throw new BookingError(404, 'Booking not found.')
    if (booking.status !== 'PENDING') return (await bookings(db, userId, id))[0]

    const seats = await db.query(`
      SELECT seat_id FROM app.show_seats WHERE booking_id = $1
      ORDER BY seat_id FOR UPDATE
    `, [id])
    const active = await db.query(`
      SELECT b.id FROM app.bookings b JOIN app.shows sh ON sh.id = b.show_id
      WHERE b.id = $1 AND b.expires_at > statement_timestamp() AND sh.starts_at > statement_timestamp()
    `, [id])
    if (!active.rowCount || seats.rowCount !== booking.seat_count) {
      throw new BookingError(409, 'This hold has expired. Please choose seats again.')
    }

    // The demo has no external gateway. All writes succeed or roll back together.
    if (outcome !== 'release') {
      await db.query(`
        INSERT INTO app.payments (booking_id, amount_paise, outcome) VALUES ($1, $2, $3)
      `, [id, booking.total_paise, outcome.toUpperCase()])
    }
    if (outcome === 'success') {
      await db.query("UPDATE app.bookings SET status = 'CONFIRMED' WHERE id = $1", [id])
      await db.query(`
        INSERT INTO app.tickets (booking_id, show_id, seat_id)
        SELECT booking_id, show_id, seat_id FROM app.show_seats WHERE booking_id = $1
      `, [id])
      // A separate worker can only see this event after the tickets commit.
      await db.query('INSERT INTO app.booking_outbox (booking_id) VALUES ($1)', [id])
    } else {
      if (outcome === 'release') {
        await db.query('UPDATE app.bookings SET expires_at = statement_timestamp() WHERE id = $1', [id])
      } else {
        await db.query("UPDATE app.bookings SET status = 'FAILED' WHERE id = $1", [id])
      }
      await db.query('UPDATE app.show_seats SET booking_id = NULL WHERE booking_id = $1', [id])
    }
    return (await bookings(db, userId, id))[0]
  })
}
