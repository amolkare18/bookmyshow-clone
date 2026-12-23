import { useEffect, useRef, useState } from 'react'
import { bookingRequest, money, useBooking } from './booking.jsx'

export default function SeatPicker({ show }) {
  const { token, revision, refresh, setAccountOpen } = useBooking()
  const [seats, setSeats] = useState(show.seats)
  const [ids, setIds] = useState([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [stale, setStale] = useState(false)
  const initialRevision = useRef(revision)
  const activeToken = useRef(token)
  activeToken.current = token

  // Poll only the visible show. The server still verifies every seat under lock.
  useEffect(() => {
    const controller = new AbortController()
    let loading = false
    async function reload() {
      if (loading || document.hidden) return
      loading = true
      try {
        const res = await fetch('/api/shows/' + show.id + '/seats', { signal: controller.signal })
        if (!res.ok) throw new Error()
        const rows = await res.json()
        if (!controller.signal.aborted) {
          setSeats(rows)
          setStale(false)
        }
      } catch {
        if (!controller.signal.aborted) setStale(true)
      } finally {
        loading = false
      }
    }
    if (revision !== initialRevision.current) reload()
    const interval = setInterval(reload, 15000)
    document.addEventListener('visibilitychange', reload)
    return () => {
      controller.abort()
      clearInterval(interval)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [show.id, revision])

  const available = seats.filter(s => s.availability === 'AVAILABLE')
  const selected = available.filter(s => ids.includes(s.seat_id))
  const total = selected.reduce((sum, s) => sum + s.price_paise, 0)
  const rows = Object.groupBy(seats, seat => seat.row_label)

  useEffect(() => {
    if (selected.length !== ids.length && !busy) {
      setIds([])
      setProblem('Availability changed. Please select your seats again.')
    }
  }, [selected.length, ids.length, busy])

  function toggle(id) {
    setProblem('')
    setIds(current => current.includes(id) ? current.filter(x => x !== id) : [...current, id])
  }

  async function hold() {
    if (!token) return setAccountOpen(true)
    setProblem('')
    setBusy(true)
    try {
      await bookingRequest(token, 'bookings', 'POST', { showId: show.id, seatIds: ids })
      setIds([])
      if (activeToken.current === token) setAccountOpen(true)
    } catch (error) {
      setIds([])
      setProblem(error.message)
    } finally {
      setBusy(false)
      refresh()
    }
  }

  return (
    <>
      <div className="summary">
        <h2>{show.title}</h2>
        <span>{available.length} of {seats.length} available</span>
      </div>
      <p className="show-info">
        <span>{show.screen_name} · {new Date(show.starts_at).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })} IST</span>
        <span>{show.language} · {show.duration_minutes} min</span>
        <span>{money(Math.min(...seats.map(s => s.price_paise)))}–{money(Math.max(...seats.map(s => s.price_paise)))}</span>
      </p>
      <p className="synopsis">{show.synopsis}</p>
      <div className="screen">Screen</div>
      <div className="seats">
        {Object.entries(rows).map(([label, row]) => (
          <div className="row" key={label}>
            <b>{label}</b>
            {row.map(seat => (
              <button key={seat.seat_id} className={'chair ' + seat.availability}
                aria-label={label + seat.seat_number + ' ' + seat.availability + ' ' + money(seat.price_paise)}
                aria-pressed={ids.includes(seat.seat_id)}
                disabled={busy || seat.availability !== 'AVAILABLE'}
                onClick={() => toggle(seat.seat_id)}>
                {seat.seat_number}
              </button>
            ))}
            <small>{money(row[0].price_paise)}</small>
          </div>
        ))}
      </div>
      <div className="legend">
        <span><i className="AVAILABLE" />Available</span>
        <span><i className="selected" />Selected</span>
        <span><i className="HELD" />Held</span>
        <span><i className="BOOKED" />Booked</span>
      </div>
      {problem && <p className="booking-error" role="alert">{problem}</p>}
      {stale && <p role="status">Seat updates paused. Retrying shortly…</p>}
      <div className="selection">
        <div aria-live="polite">
          <b>{selected.length ? selected.map(s => s.row_label + s.seat_number).join(', ') : 'Select your seats'}</b>
          <p>{selected.length ? money(total) + ' total · ' : ''}Hold for up to 5 minutes</p>
        </div>
        <button className="primary" onClick={hold} disabled={busy || !selected.length || selected.length !== ids.length}>
          {busy ? 'Reserving…' : token ? 'Hold seats' : 'Sign in to hold'}
        </button>
      </div>
    </>
  )
}
