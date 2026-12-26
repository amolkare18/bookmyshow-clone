import { catalogRoutes } from './modules/catalog/routes.js'
import express from 'express'
import { requireUser } from './auth.js'
import { bookingRoutes } from './modules/bookings/routes.js'
import { bookings } from './modules/bookings/service.js'
import { createRateLimiters } from './middleware/rateLimit.js'
import { RateStoreError } from './middleware/redis.js'

export function createApp(pool, supabase = null, ratePolicies = {}, { behindVercel = false } = {}) {
  const app = express()
  // Vercel overwrites X-Forwarded-For. Direct local requests must not control req.ip.
  if (behindVercel) app.set('trust proxy', 1)
  const limits = createRateLimiters(ratePolicies)
  app.use('/api', limits.api)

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

  app.use('/api/shows', catalogRoutes(pool))
  app.use('/api/bookings', bookingRoutes(pool, supabase, limits.bookingWrites))
  app.get('/api/me/bookings', requireUser(supabase), async (req, res) => {
    res.json(await bookings(pool, req.user.id))
  })

  app.use((error, req, res, next) => {
    if (error instanceof RateStoreError) {
      return res.status(503).set('Cache-Control', 'no-store').json({
        error: 'Cannot check request limits right now. Please try again shortly.',
      })
    }
    console.error(error.message)
    res.status(500).json({ error: 'Could not load the cinema data' })
  })
  return app
}
