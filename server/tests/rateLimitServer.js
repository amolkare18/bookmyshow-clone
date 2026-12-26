import { once } from 'node:events'
import { createApp } from '../src/app.js'

export async function start(t, policies = {}, options) {
  const calls = { auth: 0, query: 0, connect: 0 }
  const pool = {
    async query(sql) {
      calls.query++
      return { rows: sql.includes('AS confirmed') ? [{ confirmed: 0 }] : [] }
    },
    async connect() {
      calls.connect++
      throw new Error('Rejected requests must never start a booking transaction')
    },
  }
  const supabase = {
    auth: {
      async getUser(token) {
        calls.auth++
        const id = { alice: 'alice-id', 'alice-refreshed': 'alice-id', bob: 'bob-id' }[token]
        return { data: { user: id ? { id } : null } }
      },
    },
  }
  const app = createApp(pool, supabase, policies, options)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  const base = 'http://127.0.0.1:' + server.address().port
  async function request(path, { token, method = 'GET', body, headers = {} } = {}) {
    return fetch(base + path, {
      method,
      headers: {
        ...token ? { Authorization: 'Bearer ' + token } : {},
        ...body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  }
  return { calls, request }
}
