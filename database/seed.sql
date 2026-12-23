-- Run once with the migrations, on an empty app schema.
INSERT INTO app.movies (title, synopsis, duration_minutes) VALUES
  ('Orbit Nine', 'A pilot follows a distress signal to the far side of the moon.', 134),
  ('Monsoon Express', 'Two strangers share the last train out of Mumbai.', 118),
  ('Sunday Club', 'A neighbourhood cricket team reunites for one last match.', 106);

INSERT INTO app.screens (cinema_name, screen_name) VALUES
  ('Regal Cinemas', 'Screen 1'),
  ('Regal Cinemas', 'Screen 2');

-- Six rows of eight chairs in each room. The aisle is a display detail.
INSERT INTO app.seats (screen_id, row_label, seat_number)
SELECT id, row_label, seat_number
FROM app.screens
CROSS JOIN unnest(ARRAY['A','B','C','D','E','F']) AS row_label
CROSS JOIN generate_series(1, 8) AS seat_number;

-- Start the demo on the day after setup in India. Keep times fixed on restart.
WITH schedule (title, room, language, show_time) AS (
  VALUES
    ('Orbit Nine',      'Screen 1', 'English', TIME '18:00'),
    ('Orbit Nine',      'Screen 1', 'English', TIME '21:00'),
    ('Monsoon Express', 'Screen 2', 'Hindi',   TIME '15:00'),
    ('Monsoon Express', 'Screen 2', 'Hindi',   TIME '19:30'),
    ('Sunday Club',     'Screen 1', 'Marathi', TIME '12:30'),
    ('Sunday Club',     'Screen 1', 'Marathi', TIME '15:30')
)
INSERT INTO app.shows (movie_id, screen_id, language, starts_at)
SELECT m.id, sc.id, t.language,
  ((now() AT TIME ZONE 'Asia/Kolkata')::date + 1 + t.show_time) AT TIME ZONE 'Asia/Kolkata'
FROM schedule t
JOIN app.movies m ON m.title = t.title
JOIN app.screens sc ON sc.screen_name = t.room;

-- 6 screenings × 48 chairs = 288 independently reservable seats.
INSERT INTO app.show_seats (show_id, seat_id, screen_id, price_paise)
SELECT sh.id, s.id, sh.screen_id,
  CASE WHEN s.row_label IN ('E', 'F') THEN 30000 ELSE 20000 END
FROM app.shows sh
JOIN app.seats s ON s.screen_id = sh.screen_id;
