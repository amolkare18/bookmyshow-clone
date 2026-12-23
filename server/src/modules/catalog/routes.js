import { Router } from 'express'
import { findShow, listSeats, listShows } from './queries.js'

export function catalogRoutes(pool) {
  const router = Router()

  router.get('/', async (req, res) => {
    const { title = '' } = req.query
    if (typeof title !== 'string' || title.length > 100 || title.includes('\0')) {
      return res.status(400).json({ error: 'Enter a single title of up to 100 characters.' })
    }
    res.json(await listShows(pool, title.trim()))
  })

  // Both detail and seat-map routes take the same PostgreSQL integer ID.
  router.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) {
      return res.status(400).json({ error: 'Invalid show ID' })
    }
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.get('/:id', async (req, res) => {
    const show = await findShow(pool, req.params.id)
    if (!show) return res.status(404).json({ error: 'Show unavailable or already started.' })
    const seats = await listSeats(pool, show.id)
    res.json({ ...show, seats })
  })

  router.get('/:id/seats', async (req, res) => {
    const seats = await listSeats(pool, req.params.id)
    if (!seats.length) return res.status(404).json({ error: 'No seats for this show' })
    res.json(seats)
  })

  return router
}
