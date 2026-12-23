-- Only create seats for the six new shows. Existing tickets stay with their original shows.
WITH schedule (title, room, language, show_time) AS (
  VALUES
    ('Orbit Nine',      'Screen 1', 'English', TIME '18:00'),
    ('Orbit Nine',      'Screen 1', 'English', TIME '21:00'),
    ('Monsoon Express', 'Screen 2', 'Hindi',   TIME '15:00'),
    ('Monsoon Express', 'Screen 2', 'Hindi',   TIME '19:30'),
    ('Sunday Club',     'Screen 1', 'Marathi', TIME '12:30'),
    ('Sunday Club',     'Screen 1', 'Marathi', TIME '15:30')
), new_shows AS (
  INSERT INTO app.shows (movie_id, screen_id, language, starts_at)
  SELECT m.id, sc.id, t.language,
    ((now() AT TIME ZONE 'Asia/Kolkata')::date + 1 + t.show_time) AT TIME ZONE 'Asia/Kolkata'
  FROM schedule t
  JOIN app.movies m ON m.title = t.title
  JOIN app.screens sc ON sc.screen_name = t.room AND sc.cinema_name = 'Regal Cinemas'
  ON CONFLICT (screen_id, starts_at) DO NOTHING
  RETURNING id, screen_id
)

-- 6 screenings × 48 chairs = 288 independently reservable seats.
INSERT INTO app.show_seats (show_id, seat_id, screen_id, price_paise)
SELECT sh.id, s.id, sh.screen_id,
  CASE WHEN s.row_label IN ('E', 'F') THEN 30000 ELSE 20000 END
FROM new_shows sh
JOIN app.seats s ON s.screen_id = sh.screen_id;
