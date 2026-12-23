import SeatPicker from './SeatPicker.jsx'
import { BookingProvider } from './booking.jsx'
import { useEffect, useRef, useState } from 'react'
import Account from './Account.jsx'

function formatDate(value, options) {
  return new Date(value).toLocaleString('en-US', { timeZone: 'Asia/Kolkata', ...options })
}

function time(value) {
  return formatDate(value, { hour: 'numeric', minute: '2-digit' })
}

function day(value) {
  return formatDate(value, { weekday: 'short', day: 'numeric', month: 'short' })
}

// A slow response from an earlier search must never replace a newer result.
function useCatalog(path) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch(path, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 404
          ? 'This show is no longer available. Choose another time.'
          : 'Could not load the catalog.')
        return response.json()
      })
      .then(data => {
        if (!controller.signal.aborted) setResult({ path, data })
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ path, error: error.message })
      })
    return () => controller.abort()
  }, [path, attempt])

  function retry() {
    setResult(null)
    setAttempt(value => value + 1)
  }
  return { ...(result?.path === path ? result : null), retry }
}

function Search({ value, onChange }) {
  const input = useRef(null)
  return (
    <div role="search" className="search">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" />
      </svg>
      <input ref={input} type="search" value={value} maxLength={100}
        placeholder="Search movies by title" aria-label="Search movies by title"
        onChange={event => onChange(event.target.value)} />
      {value && <button aria-label="Clear search" onClick={() => {
        onChange('')
        input.current.focus()
      }}>×</button>}
    </div>
  )
}

function CatalogError({ error, retry }) {
  return <div role="alert"><p>{error}</p><button onClick={retry}>Try again</button></div>
}

function ShowDetails({ id }) {
  const { data: show, error, retry } = useCatalog('/api/shows/' + id)
  if (error) return <CatalogError error={error} retry={retry} />
  if (!show) return <p role="status">Loading show details…</p>

  if (!show.seats.length) return <p>No seat map available.</p>
  return <SeatPicker key={id} show={show} />
}

function Schedule({ query, clear }) {
  const path = query ? '/api/shows?' + new URLSearchParams({ title: query }) : '/api/shows'
  const { data: shows, error, retry } = useCatalog(path)
  const [selectedId, setSelectedId] = useState(null)
  if (error) return <CatalogError error={error} retry={retry} />
  if (!shows) return <p role="status">Loading shows…</p>
  if (!shows.length) return (
    <section className="empty" role="status">
      <h2>{query ? 'No shows found for “' + query + '”' : 'No upcoming shows'}</h2>
      {query && <><p>Try a shorter title or check the spelling.</p>
        <button onClick={clear}>Show all movies</button></>}
    </section>
  )

  const current = shows.find(show => show.id === selectedId) ?? shows[0]
  const movies = Object.values(Object.groupBy(shows, show =>
    [show.movie_id, show.language, show.cinema_name, day(show.starts_at)].join('|')))
  const multipleDays = shows.some(show => day(show.starts_at) !== day(current.starts_at))
  return (
    <>
      <div className="venue">
        <h1>{current.cinema_name}</h1>
        <span>{formatDate(current.starts_at, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      <div className="layout">
        <section className="movies" aria-label="Movie showtimes">
          {movies.map(group => {
            const movie = group[0]
            return (
              <article key={movie.id}>
                <div aria-hidden="true" className="poster" data-title={movie.title} />
                <div>
                  <h2>{movie.title}</h2>
                  <p>{movie.language} · {movie.duration_minutes} min{multipleDays && ' · ' + day(movie.starts_at)}</p>
                  {group.map(show => (
                    <button key={show.id} aria-pressed={current.id === show.id}
                      aria-label={movie.title + ' at ' + time(show.starts_at) + ', ' + day(show.starts_at) + ', ' + show.screen_name}
                      onClick={() => setSelectedId(show.id)}>
                      {time(show.starts_at)}
                    </button>
                  ))}
                </div>
              </article>
            )
          })}
        </section>
        <section className="map" aria-label="Show details and seat availability" aria-live="polite">
          <ShowDetails id={current.id} />
        </section>
      </div>
      <footer>Seats are reserved only after you hold them. All payments are simulated.</footer>
    </>
  )
}

export default function App() {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')

  // Debounce typing so a single word usually makes just one API request.
  useEffect(() => {
    const title = input.trim()
    const timer = setTimeout(() => setQuery(title), title ? 300 : 0)
    return () => clearTimeout(timer)
  }, [input])

  return (
    <BookingProvider>
      <header>
        <strong><span className="ticket" aria-hidden="true">★</span>Showtime</strong>
        <Search value={input} onChange={setInput} />
        <Account />
      </header>
      <main><Schedule query={query} clear={() => setInput('')} /></main>
    </BookingProvider>
  )
}
