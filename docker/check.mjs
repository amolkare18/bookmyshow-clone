// Run inside the app container. Only public GET requests, no user or booking writes.
import assert from 'node:assert/strict'

async function get(path, status = 200) {
  const response = await fetch('http://127.0.0.1:3000' + path)
  assert.equal(response.status, status, path)
  return response
}

const html = await (await get('/')).text()
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
assert.ok(assets.length >= 2, 'Expected the built React script and stylesheet')
for (const [, path] of assets) await get(path)

const auth = await (await get('/api/auth/config')).json()
if (process.argv.includes('--preview')) assert.equal(auth, null)
else assert.ok(auth?.url && auth?.publishableKey, 'Missing Supabase public configuration')
await get('/api/me', 401)
for (const path of ['/.env', '/server/.env', '/.local/prod-ca-2021.crt', '/package.json']) {
  await get(path, 404)
}

const shows = await (await get('/api/shows')).json()
assert.ok(shows.length, 'No upcoming shows. Refresh the demo schedule.')
const query = encodeURIComponent(shows[0].title)
const matches = await (await get('/api/shows?title=' + query)).json()
assert.ok(matches.some(show => show.id === shows[0].id))
const show = await (await get('/api/shows/' + shows[0].id)).json()
assert.ok(show.seats.length > 0)
console.log('React assets, auth configuration, private paths, search and seat map passed.')
