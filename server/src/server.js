import { createApp } from './app.js'
import { configureAuth } from './auth.js'
import { openDatabase } from './db/pool.js'

const supabase = configureAuth(process.env)
const db = await openDatabase()
const app = createApp(db.pool, supabase)
app.listen(3000, '127.0.0.1', () => {
  console.log('Movie API ready at http://127.0.0.1:3000/api/shows')
})
