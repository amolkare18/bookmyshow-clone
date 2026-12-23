import { createClient } from '@supabase/supabase-js'

// React and Express use the same project. Only the public settings cross the API.
export async function loadSupabase() {
  const response = await fetch('/api/auth/config')
  if (!response.ok) throw new Error('Could not load sign-in settings.')
  const config = await response.json()
  if (!config) return null
  return createClient(config.url, config.publishableKey)
}

export async function loadAccount(accessToken, signal) {
  const response = await fetch('/api/me', {
    headers: { Authorization: 'Bearer ' + accessToken },
    signal,
  })
  if (response.status === 401) throw new Error('Your session has expired. Sign out and sign in again.')
  if (!response.ok) throw new Error('Unable to verify your account. Try again.')
  return response.json()
}
