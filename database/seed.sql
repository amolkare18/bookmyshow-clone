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
