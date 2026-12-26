import express from 'express'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { configureAuth } from './auth.js'
import { openDatabase } from './db/pool.js'
import { refreshDemoSchedule } from './db/setup.js'
import { connectRedis, redisPolicies } from './middleware/redis.js'

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API PORT')
const supabase = configureAuth(process.env)
const url = process.env.REDIS_URL?.trim()
const redis = url ? await connectRedis(url) : null
const db = await openDatabase()
db.pool.on('error', () => console.error('Idle database connection lost.'))
if (process.env.REFRESH_DEMO_SHOWS === 'true') await refreshDemoSchedule(db.pool)
const app = createApp(db.pool, supabase, redis ? redisPolicies(redis) : {}, {
  behindVercel: process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'development',
})
// In Docker the built React client and API share a single browser origin.
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(fileURLToPath(new URL('../../client/dist/', import.meta.url))))
}
app.listen(port, host, () => {
  console.log(`Movie API ready at http://${host}:${port}/api/shows`)
  console.log('Rate limit store:', redis ? 'Redis' : 'in-process memory')
})
