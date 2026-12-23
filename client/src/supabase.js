import { createClient } from '@supabase/supabase-js'

// Share a single SDK instance and token refresh timer across React remounts.
let clientPromise
export function loadSupabase() {
  clientPromise ??= createBrowserClient()
  return clientPromise
}

async function createBrowserClient() {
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
