// A movie has many screenings. Keep the show ID and movie ID separate.
const showFields = `
  SELECT sh.id, sh.movie_id, m.title, m.duration_minutes, sh.language,
         sh.starts_at, sc.cinema_name, sc.screen_name`
const showTables = `
  FROM app.shows sh
  JOIN app.movies m ON m.id = sh.movie_id
  JOIN app.screens sc ON sc.id = sh.screen_id`

export async function listShows(pool, title) {
  // ! is our escape character. Only the two % signs we add are wildcards.
  const literal = title.replace(/[!%_]/g, '!$&')
  const { rows } = await pool.query(`
    ${showFields}
    ${showTables}
    WHERE sh.starts_at > now() AND m.title ILIKE $1 ESCAPE '!'
    ORDER BY sh.starts_at, sh.id
  `, ['%' + literal + '%'])
  return rows
}

export async function findShow(pool, id) {
  const { rows } = await pool.query(`
    ${showFields}, m.synopsis
    ${showTables}
    WHERE sh.id = $1 AND sh.starts_at > now()
  `, [id])
  return rows[0]
}

export async function listSeats(pool, id) {
  const { rows } = await pool.query(`
    SELECT seat_id, row_label, seat_number, price_paise, availability
    FROM app.seat_availability
    WHERE show_id = $1
    ORDER BY row_label, seat_number
  `, [id])
  return rows
}
