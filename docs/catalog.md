# Lesson 3 · Search by movie title and open a show

Run `npm run dev`, open [Showtime](http://127.0.0.1:5173/) and type **oRBi**. On the sample schedule you should see one movie and two time buttons. Click **9 PM** and watch the details update.

## 1. Turn typing into an HTTP request

In [App.jsx](../client/src/App.jsx), `input` changes immediately as you type. After 300 milliseconds without another keystroke, React copies the trimmed value to `query`. This delay is called **debouncing**. Typing a word quickly usually sends one request. `URLSearchParams` encodes spaces and punctuation so they reach Express as part of the title.

Open [the search response](http://127.0.0.1:3000/api/shows?title=oRBi). Notice the two records have the same `movie_id` and different `id` values. Each result represents a specific screening.

## 2. Validate and search

The [catalog router](../server/src/modules/catalog/routes.js) reads `req.query.title`. Blank text means browse. A repeated title parameter, a null character or a title over 100 characters returns HTTP 400. A valid search with no matches returns HTTP 200 and an empty array.

The [query module](../server/src/modules/catalog/queries.js) joins three tables. Try this shorter version in the Supabase SQL editor.

```sql
SELECT m.title, sh.id, sh.starts_at AT TIME ZONE 'Asia/Kolkata' AS local_time,
       sc.cinema_name, sc.screen_name
FROM app.shows sh
JOIN app.movies m ON m.id = sh.movie_id
JOIN app.screens sc ON sc.id = sh.screen_id
WHERE sh.starts_at > now() AND m.title ILIKE '%oRBi%'
ORDER BY sh.starts_at, sh.id;
```

- `movies` supplies the title. `shows` supplies the screening ID, language and time. `screens` supplies the venue.
- `ILIKE` ignores case. The surrounding percent signs allow characters before and after the search term.
- The application passes the pattern separately as `$1`. PostgreSQL treats the user's text as data. We also escape literal `%`, `_` and `!` so typing a wildcard cannot accidentally match every film.

## 3. Fetch details only for the selected time

The list response leaves out the seat maps. [ShowDetails](../client/src/App.jsx) sends `GET /api/shows/<id>` using the selected screening ID. Express loads the synopsis and screening metadata, then queries the existing `app.seat_availability` view. The response includes seat prices in paise and excludes customer and booking IDs. A malformed ID returns 400. A missing or already-started show returns 404.

React displays the available count and divides prices by 100 to show rupees. Switching quickly cancels the previous fetch using `AbortController`. A response for an older selection cannot overwrite the current one. Seat availability is a snapshot. The [booking transaction](booking.md) checks it again under row locks when reserving seats.

## 4. Check whether we need an index

Prefix the SQL above with `EXPLAIN ANALYZE` to see how PostgreSQL runs it. In our hosted demo, PostgreSQL scanned three movie rows, matched one and used the existing `shows_by_movie` index to find both upcoming screenings. Plans can change with data size. If title matching becomes slow as the catalog grows, measure it again and try a [trigram index](https://www.postgresql.org/docs/current/pgtrgm.html).

## 5. Check the edge cases

Search for **missing movie**, then choose **Show all movies**. Open another time and compare its screen and price. Run `npm test` to exercise these [API and database rules](../server/tests/database.test.js) in a temporary database. When all demo times have passed, `npm run db:setup` adds a new [schedule](../database/schedule.sql) for tomorrow without moving past tickets.
