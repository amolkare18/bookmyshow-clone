import { createApp } from './app.js'
import { configureAuth } from './auth.js'
import { openDatabase } from './db/pool.js'
import { connectRedis, redisPolicies } from './middleware/redis.js'

const port = Number(process.env.PORT || 3000)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API PORT')
const supabase = configureAuth(process.env)
const url = process.env.REDIS_URL?.trim()
const redis = url ? await connectRedis(url) : null
const db = await openDatabase()
const app = createApp(db.pool, supabase, redis ? redisPolicies(redis) : {})
app.listen(port, '127.0.0.1', () => {
  console.log('Movie API ready at http://127.0.0.1:' + port + '/api/shows')
  console.log('Rate limit store:', redis ? 'Redis' : 'in-process memory')
})
