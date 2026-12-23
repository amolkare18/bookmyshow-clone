import { useEffect, useRef, useState } from 'react'
import { loadAccount, loadSupabase } from './supabase.js'
import { BookingList, bookingRequest, useBooking } from './booking.jsx'
import './account.css'

function AuthForm({ supabase, onSuccess }) {
  const [signup, setSignup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const credentials = { email: fields.get('email').trim(), password: fields.get('password') }
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const { data, error } = signup
        ? await supabase.auth.signUp({
            ...credentials,
            options: { emailRedirectTo: window.location.origin + '/' },
          })
        : await supabase.auth.signInWithPassword(credentials)
      if (error) {
        setError(error.code === 'invalid_credentials' ? 'Incorrect email or password.' : error.message)
      } else if (signup && !data.session) {
        form.reset()
        setSignup(false)
        setMessage('Check your inbox for a confirmation link before signing in.')
      } else {
        onSuccess()
      }
    } catch {
      setError('Could not reach Supabase. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <h2 id="account-title">{signup ? 'Create an account' : 'Sign in to Showtime'}</h2>
      <p>{signup ? 'Use your email to get started.' : 'Enter your email and password to continue.'}</p>
      {message && <p role="status">{message}</p>}
      <label>Email
        <input name="email" type="email" autoComplete="email" placeholder="you@example.com" required />
      </label>
      <label>Password
        <input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'}
          minLength={signup ? 8 : undefined} placeholder={signup ? 'At least 8 characters' : 'Your password'} required />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}
      </button>
      <div className="switch-mode">
        {signup ? 'Already registered?' : 'New to Showtime?'}
        <button type="button" disabled={busy} onClick={() => {
          setSignup(!signup)
          setError('')
          setMessage('')
        }}>{signup ? 'Sign in' : 'Create account'}</button>
      </div>
    </form>
  )
}

export default function Account() {
  const dialog = useRef(null)
  const { accountOpen: open, setAccountOpen: setOpen, token, setToken, revision } = useBooking()
  const [supabase, setSupabase] = useState(null)
  const [ready, setReady] = useState(false)
  const [profile, setProfile] = useState(null)
  const [problem, setProblem] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (open) dialog.current.showModal()
    else dialog.current.close()
  }, [open])

  // Supabase restores a saved session on reload and refreshes short-lived JWTs.
  useEffect(() => {
    let active = true
    let subscription
    loadSupabase().then(client => {
      if (!active) return
      if (!client) {
        setReady(true)
        return
      }
      setSupabase(client)
      subscription = client.auth.onAuthStateChange((event, session) => {
        setToken(session?.access_token ?? null)
        setReady(true)
        if (event === 'SIGNED_OUT') dialog.current?.close()
      }).data.subscription
    }).catch(error => {
      setProblem(error.message || 'Sign-in settings are unavailable. Reload to try again.')
      setReady(true)
    })
    return () => {
      active = false
      subscription?.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!token || !open) {
      setProfile(null)
      return
    }
    const controller = new AbortController()
    setProblem('')
    Promise.all([loadAccount(token, controller.signal), bookingRequest(token, 'me/bookings')])
      .then(([account, records]) => {
        if (!controller.signal.aborted) setProfile({ ...account, records, token })
      })
      .catch(error => {
        if (!controller.signal.aborted) setProblem(error.message)
      })
    return () => controller.abort()
  }, [token, retry, open, revision])

  async function signOut() {
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
      setProblem('')
    } catch {
      setProblem('Sign-out failed. Please try again.')
    }
  }

  return (
    <>
      <button className="primary account-button" disabled={!ready}
        onClick={() => setOpen(true)}>
        {!ready ? 'Loading…' : !supabase ? 'Guest preview' : token ? 'My account' : 'Sign in'}
      </button>
      <dialog className="account" ref={dialog} aria-labelledby="account-title" onClose={() => setOpen(false)}>
        <button className="close" aria-label="Close" onClick={() => dialog.current.close()}>×</button>
        <span className="ticket" aria-hidden="true">★</span>
        {open && (!supabase ? (
          <>
            <h2 id="account-title">Guest preview</h2>
            <p>{problem || 'Connect Supabase in server/.env to enable accounts. You can still browse every show.'}</p>
          </>
        ) : !token ? (
          <AuthForm supabase={supabase} onSuccess={() => setOpen(false)} />
        ) : (
          <>
            <h2 id="account-title">My bookings</h2>
            {profile?.token === token && <>
              <p className="account-email">{profile.email}</p>
              <div className="count">Confirmed bookings <b>{profile.confirmedBookings}</b></div>
              <BookingList records={profile.records} />
            </>}
            {profile?.token !== token && !problem && <p role="status">Loading your bookings…</p>}
            {problem && <p role="alert">{problem}</p>}
            {problem && <button onClick={() => setRetry(retry + 1)}>Try again</button>}
            <button className="signout" onClick={signOut}>Sign out</button>
          </>
        ))}
      </dialog>
    </>
  )
}
