import { createClient } from '@supabase/supabase-js'

export function configureAuth(env) {
  const url = env.SUPABASE_URL?.trim()
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim()
  if (!url && !publishableKey) return null

  // Only these two validated fields will be sent to React.
  if (!url || !/^sb_publishable_[\w-]+$/.test(publishableKey ?? '')) {
    throw new Error('Set SUPABASE_URL and a Supabase publishable key in server/.env')
  }
  const endpoint = new URL(url)
  const local = ['127.0.0.1', 'localhost'].includes(endpoint.hostname)
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' ||
      endpoint.search || endpoint.hash ||
      !(endpoint.protocol === 'https:' || (local && endpoint.protocol === 'http:'))) {
    throw new Error('Use the Supabase project URL without credentials or a path')
  }

  const client = createClient(endpoint.origin, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return { publicConfig: { url: endpoint.origin, publishableKey }, auth: client.auth }
}

export function requireUser(supabase) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return res.status(401).json({ error: 'Sign in to continue.' })
    if (!supabase) return res.status(503).json({ error: 'Sign-in is not configured.' })

    // Verify with this project's Auth server. Never take a user ID from the browser.
    const { data, error } = await supabase.auth.getUser(token)
    if (error && (!error.status || error.status >= 500 || error.status === 429)) {
      return res.status(503).json({ error: 'Could not verify the session. Try again.' })
    }
    if (error || !data.user?.id || data.user.is_anonymous) {
      return res.status(401).json({ error: 'Please sign in again.' })
    }
    req.user = { id: data.user.id, email: data.user.email }
    next()
  }
}
