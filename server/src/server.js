import { createApp } from './app.js'
import { openDatabase } from './db/pool.js'

const db = await openDatabase()
const app = createApp(db.pool)
app.listen(3000, '127.0.0.1', () => {
  console.log('Movie API ready at http://127.0.0.1:3000/api/shows')
})
