import express from 'express'
import { requireUser } from './auth.js'

export function createApp(pool, supabase = null) {
  const app = express()

  app.get('/api/auth/config', (req, res) => {
    res.set('Cache-Control', 'no-store').json(supabase?.publicConfig ?? null)
  })

  app.get('/api/me', requireUser(supabase), async (req, res) => {
    const { rows } = await pool.query(`
      SELECT count(*)::int AS confirmed
      FROM app.bookings WHERE user_id = $1 AND status = 'CONFIRMED'
    `, [req.user.id])
    res.json({ ...req.user, confirmedBookings: rows[0].confirmed })
  })

  app.get('/api/shows', async (req, res) => {
    const { rows } = await pool.query(`
      SELECT sh.id, sh.movie_id, m.title, m.duration_minutes, sh.language,
             sh.starts_at, sc.cinema_name, sc.screen_name
      FROM app.shows sh
      JOIN app.movies m ON m.id = sh.movie_id
      JOIN app.screens sc ON sc.id = sh.screen_id
      ORDER BY m.id, sh.starts_at
    `)
    res.json(rows)
  })

  app.get('/api/shows/:id/seats', async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
      return res.status(400).json({ error: 'Invalid show ID' })
    }
    const { rows } = await pool.query(`
      SELECT seat_id, row_label, seat_number, price_paise, availability
      FROM app.seat_availability
      WHERE show_id = $1
      ORDER BY row_label, seat_number
    `, [id])
    if (!rows.length) return res.status(404).json({ error: 'No seats for this show' })
    res.json(rows)
  })

  app.use((error, req, res, next) => {
    console.error(error.message)
    res.status(500).json({ error: 'Could not load the cinema data' })
  })
  return app
}
