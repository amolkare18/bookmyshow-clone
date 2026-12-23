import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import './booking.css'

const BookingContext = createContext(null)
export const useBooking = () => useContext(BookingContext)
export const money = paise => '₹' + (paise / 100).toLocaleString('en-IN')

export async function bookingRequest(token, path, method = 'GET', body) {
  const response = await fetch('/api/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not update the booking.')
  return data
}

// Account owns the Supabase session. Both the seat picker and the account
// dialog need the current token and a way to request a fresh seat map.
export function BookingProvider({ children }) {
  const [token, setToken] = useState(null)
  const [revision, setRevision] = useState(0)
  const [accountOpen, setAccountOpen] = useState(false)
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  return (
    <BookingContext.Provider value={{ token, setToken, revision, refresh, accountOpen, setAccountOpen }}>
      {children}
    </BookingContext.Provider>
  )
}

function Countdown({ booking, onExpire }) {
  // Measure elapsed time locally against the remaining time reported by PostgreSQL.
  const [deadline] = useState(() => performance.now() + Date.parse(booking.expires_at) - Date.parse(booking.server_time))
  const [left, setLeft] = useState(() => Math.ceil((deadline - performance.now()) / 1000))
  useEffect(() => {
    const timer = setInterval(() => {
      const seconds = Math.ceil((deadline - performance.now()) / 1000)
      setLeft(seconds)
      if (seconds <= 0) {
        clearInterval(timer)
        onExpire()
      }
    }, 500)
    return () => clearInterval(timer)
  }, [deadline, onExpire])
  if (left <= 0) return <b>Expired</b>
  return <b role="timer">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left</b>
}

export function BookingList({ records }) {
  const { token, refresh } = useBooking()
  const [busy, setBusy] = useState(null)
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')
  const activeToken = useRef(token)
  activeToken.current = token

  async function finish(id, action) {
    setBusy(id)
    setProblem('')
    setMessage('')
    try {
      const path = 'bookings/' + id
      const result = action === 'release'
        ? await bookingRequest(token, path + '/hold', 'DELETE')
        : await bookingRequest(token, path + '/mock-payment', 'POST', { outcome: action })
      if (activeToken.current !== token) return
      if (result.status === 'CONFIRMED') setMessage('Booking confirmed. Your tickets are below.')
      else if (result.status === 'FAILED') setMessage('Demo payment failed. Seats released.')
      else setMessage('Seats released.')
    } catch (error) {
      setProblem(error.message)
    } finally {
      setBusy(null)
      refresh()
    }
  }

  return (
    <div className="history">
      {problem && <p role="alert">{problem}</p>}
      {message && <p role="status">{message}</p>}
      {!records.length && <p>No active holds or confirmed tickets.</p>}
      {records.map(booking => {
        const pending = booking.status === 'PENDING'
        const when = new Date(booking.starts_at).toLocaleString('en-US', {
          timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
        })
        return (
          <div key={booking.id} className="reservation">
            <div className="reservation-status">
              <span>{pending ? 'Seats held' : 'Confirmed'} · #{booking.id}</span>
              {pending && <Countdown booking={booking} onExpire={refresh} />}
            </div>
            <h3>{booking.title}</h3>
            <p>{when} IST · {booking.screen_name}<br />{booking.cinema_name}</p>
            <div className="booking-total">
              <b>{booking.seats.map(s => s.label).join(', ')}</b>
              <b>{money(booking.total_paise)}</b>
            </div>
            {pending ? (
              <>
                <button disabled={busy !== null} className="primary" onClick={() => finish(booking.id, 'success')}>
                  {busy === booking.id ? 'Updating…' : 'Confirm booking'}
                </button>
                <p className="demo-note">Demo payment · No money will be charged</p>
                <div className="actions">
                  <button disabled={busy !== null} onClick={() => finish(booking.id, 'release')}>Release seats</button>
                  <button disabled={busy !== null} onClick={() => finish(booking.id, 'failure')}>Simulate failure</button>
                </div>
              </>
            ) : (
              <div className="ticket-list">{booking.seats.map(seat =>
                <span key={seat.id}>{seat.label} · Ticket #{seat.ticket_id}</span>)}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}
