import { Router, json } from 'express'
import { requireUser } from '../../auth.js'
import { BookingError, bookings, holdSeats, finishBooking } from './service.js'

function validId(id) {
  return Number.isInteger(id) && id > 0 && id <= 2147483647
}

export function bookingRoutes(pool, supabase, writeLimit) {
  const router = Router()
  router.use(requireUser(supabase), writeLimit, json({ limit: '16kb' }))

  router.post('/', async (req, res) => {
    const { showId, seatIds } = req.body ?? {}
    if (!validId(showId) || !Array.isArray(seatIds) || !seatIds.length ||
        !seatIds.every(validId) || new Set(seatIds).size !== seatIds.length) {
      throw new BookingError(400, 'Choose a show and a nonempty list of distinct seats.')
    }
    res.status(201).json(await holdSeats(pool, req.user.id, showId, seatIds))
  })

  router.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || !validId(Number(value))) {
      return next(new BookingError(400, 'Invalid booking ID.'))
    }
    next()
  })

  router.get('/:id', async (req, res) => {
    const [booking] = await bookings(pool, req.user.id, req.params.id)
    if (!booking) throw new BookingError(404, 'Booking not found.')
    res.json(booking)
  })

  router.post('/:id/mock-payment', async (req, res) => {
    const outcome = req.body?.outcome
    if (!['success', 'failure'].includes(outcome)) throw new BookingError(400, 'Invalid demo outcome.')
    res.json(await finishBooking(pool, req.user.id, req.params.id, outcome))
  })

  router.delete('/:id/hold', async (req, res) => {
    res.json(await finishBooking(pool, req.user.id, req.params.id, 'release'))
  })

  router.use((error, req, res, next) => {
    if (error instanceof BookingError) return res.status(error.status).json({ error: error.message })
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      return res.status(error.status).json({ error: 'Invalid booking request.' })
    }
    next(error)
  })
  return router
}
