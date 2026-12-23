import { useEffect, useState } from 'react'
import Account from './Account.jsx'

function formatDate(value, options) {
  return new Date(value).toLocaleString('en-US', { timeZone: 'Asia/Kolkata', ...options })
}

function time(value) {
  return formatDate(value, { hour: 'numeric', minute: '2-digit' })
}

// Cancel a previous request if the user switches shows before it finishes.
function usePreview(path) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(path, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Request failed')
        return response.json()
      })
      .then(setData)
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [path])
  return { data, error }
}

function SeatMap({ show }) {
  const { data: seats, error } = usePreview('/api/shows/' + show.id + '/seats')
  if (error) return <p role="alert">Could not load seats. Try reloading the page.</p>
  if (!seats) return <p>Loading seats…</p>
  const rows = Object.groupBy(seats, seat => seat.row_label)
  const count = seats.filter(seat => seat.availability === 'AVAILABLE').length
  return (
    <>
      <div className="summary">
        <div>
          <h2>{show.title}</h2>
          <p>{show.screen_name} · {time(show.starts_at)} IST</p>
        </div>
        <span>{count} of {seats.length} available</span>
      </div>
      <div className="screen">Screen</div>
      <div className="seats">
        {Object.entries(rows).map(([label, row]) => (
          <div className="row" key={label}>
            <b>{label}</b>
            {row.map(seat => (
              <span key={seat.seat_id} className={'chair ' + seat.availability}
                aria-label={label + seat.seat_number + ' ' + seat.availability}>
                {seat.seat_number}
              </span>
            ))}
            <small>₹{row[0].price_paise / 100}</small>
          </div>
        ))}
      </div>
      <div className="legend">
        <span><i className="AVAILABLE" />Available</span>
        <span><i className="HELD" />Held</span>
        <span><i className="BOOKED" />Booked</span>
      </div>
    </>
  )
}

function Schedule() {
  const { data: shows, error } = usePreview('/api/shows')
  const [selected, setSelected] = useState(null)
  if (error) return <p role="alert">Cannot load shows. Check that the API is running, then reload.</p>
  if (!shows) return <p>Loading shows…</p>
  if (!shows.length) return <p>No shows scheduled yet.</p>

  const current = selected ?? shows[0]
  const movies = Object.values(Object.groupBy(shows, show => show.movie_id))
  return (
    <>
      <div className="venue">
        <h1>{current.cinema_name}</h1>
        <span>{formatDate(current.starts_at, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      <div className="layout">
        <section aria-label="Movie showtimes">
          {movies.map(group => {
            const movie = group[0]
            return (
              <article key={movie.movie_id}>
                <div aria-hidden="true" className="poster" data-title={movie.title} />
                <div>
                  <h2>{movie.title}</h2>
                  <p>{movie.language} · {movie.duration_minutes} min</p>
                  {group.map(show => (
                    <button key={show.id} aria-pressed={current.id === show.id}
                      aria-label={movie.title + ' at ' + time(show.starts_at)}
                      onClick={() => setSelected(show)}>
                      {time(show.starts_at)}
                    </button>
                  ))}
                </div>
              </article>
            )
          })}
        </section>
        <section className="map" aria-label="Seat availability" aria-live="polite">
          <SeatMap key={current.id} show={current} />
        </section>
      </div>
      <footer>Choose a showtime to compare seats. This preview doesn’t reserve tickets.</footer>
    </>
  )
}

export default function App() {
  return (
    <>
      <header>
        <strong><span className="ticket" aria-hidden="true">★</span>Showtime</strong>
        <Account />
      </header>
      <main><Schedule /></main>
    </>
  )
}
